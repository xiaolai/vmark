/**
 * Image Context Menu Hook
 *
 * Purpose: Handles actions from the image context menu — View Image, Change
 *   Image, Delete Image, Copy Image Path, and Reveal (Finder / Explorer / file
 *   manager).
 *
 * Key decisions:
 *   - Change Image replaces the src attribute without removing/reinserting node
 *   - Copy path resolves to absolute path (relative → absolute via document dir)
 *   - Reveal uses Tauri's revealItemInDir; its failure message names the platform's file manager
 *   - View Image reads the RENDERED element via `nodeDOM`, so it opens the
 *     resolved asset URL rather than the document's portable relative path
 *
 * @coordinates-with imageContextMenuStore.ts — reads menu state (position, nodePos)
 * @coordinates-with stores/imageViewerStore.ts — read-only viewer state
 * @coordinates-with services/media/imageOperations.ts — copyImageToAssets for new images
 * @module hooks/useImageContextMenu
 */

import { useCallback } from "react";
import { open, message } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { dirname, join } from "@tauri-apps/api/path";
import { imeToast as toast } from "@/services/ime/imeToast";
import type { EditorView } from "@tiptap/pm/view";
import { useImageContextMenuStore } from "@/stores/imageContextMenuStore";
import { useImageViewerStore } from "@/stores/imageViewerStore";
import { copyImageToAssets } from "@/services/media/imageOperations";
import { useDocumentFilePath } from "@/hooks/useDocumentState";
import { imageContextMenuWarn, imageContextMenuError } from "@/utils/debug";
import { revealFailedKey } from "@/utils/revealFailedKey";
import i18n from "@/i18n";
import { IMAGE_EXTENSIONS } from "@/utils/mediaExtensions";
import { attrsForSingleEdit } from "@/plugins/mediaPopup/mediaAttrUpdates";

type GetEditorView = () => EditorView | null;

// Re-entry guard for change image (prevents duplicate dialogs)
let isChangingImage = false;

/**
 * Resolve a relative image path to an absolute path.
 */
async function resolveImagePath(
  imageSrc: string,
  documentPath: string
): Promise<string | null> {
  // If already absolute or URL, return as-is
  if (imageSrc.startsWith("/") || imageSrc.startsWith("http")) {
    return imageSrc;
  }

  // Resolve relative path
  try {
    const docDir = await dirname(documentPath);
    const cleanPath = imageSrc.replace(/^\.\//, "");
    return await join(docDir, cleanPath);
  } catch (error) {
    imageContextMenuError("Failed to resolve image path:", error);
    return null;
  }
}

/** Hook that returns a handler for image context menu actions (change, delete, copy path, reveal in Finder). */
export function useImageContextMenu(getEditorView: GetEditorView) {
  const filePath = useDocumentFilePath();

  const handleAction = useCallback(
    async (action: string) => {
      const { imageSrc, imageNodePos } = useImageContextMenuStore.getState();
      const view = getEditorView();

      if (!view) {
        imageContextMenuWarn("No editor view available");
        return;
      }

      switch (action) {
        case "viewImage": {
          const node = view.state.doc.nodeAt(imageNodePos);
          if (!node || (node.type.name !== "image" && node.type.name !== "block_image")) {
            imageContextMenuWarn("No image node at position");
            return;
          }
          // The rendered element carries the RESOLVED source (asset:// for a
          // relative path); the node attribute is the portable text.
          const nodeDom = view.nodeDOM(imageNodePos);
          const img =
            nodeDom instanceof HTMLImageElement
              ? nodeDom
              : nodeDom instanceof HTMLElement
                ? nodeDom.querySelector("img")
                : null;
          if (!img) {
            imageContextMenuWarn("No rendered image for node");
            return;
          }
          // `img.src` resolves an empty attribute to the document URL; the
          // attribute keeps "nothing rendered" distinguishable.
          const src = img.currentSrc || img.getAttribute("src") || "";
          if (!src) return;
          useImageViewerStore.getState().open({
            src,
            alt: img.alt || String(node.attrs.alt ?? ""),
            trigger: img,
          });
          break;
        }

        case "change": {
          if (isChangingImage) return;
          isChangingImage = true;

          try {
            const sourcePath = await open({
              filters: [
                {
                  name: "Images",
                  extensions: [...IMAGE_EXTENSIONS],
                },
              ],
            });

            if (!sourcePath) return;

            if (!filePath) {
              await message(
                i18n.t("dialog:unsavedDocument.message"),
                { title: i18n.t("dialog:unsavedDocument.title"), kind: "warning" }
              );
              return;
            }

            // Copy new image to assets folder
            const relativePath = await copyImageToAssets(
              sourcePath as string,
              filePath
            );

            // Update the image node with new src
            const { state, dispatch } = view;
            const node = state.doc.nodeAt(imageNodePos);

            if (!node || (node.type.name !== "image" && node.type.name !== "block_image")) {
              imageContextMenuWarn("No image node at position");
              return;
            }

            const tr = state.tr.setNodeMarkup(
              imageNodePos,
              null,
              // New source, so the node no longer stands for its old
              // `![alt][id]` reference — keeping it would re-emit the
              // reference and discard the image the user just chose.
              attrsForSingleEdit(node.attrs, "src", relativePath),
            );

            dispatch(tr);
          } catch (error) {
            imageContextMenuError("Failed to change image:", error);
            await message(i18n.t("dialog:toast.failedToChangeImage"), { kind: "error" });
          } finally {
            isChangingImage = false;
          }
          break;
        }

        case "delete": {
          const { state, dispatch } = view;
          const node = state.doc.nodeAt(imageNodePos);

          if (!node || (node.type.name !== "image" && node.type.name !== "block_image")) {
            imageContextMenuWarn("No image node at position");
            return;
          }

          const tr = state.tr.delete(imageNodePos, imageNodePos + node.nodeSize);
          dispatch(tr);
          break;
        }

        case "copyPath": {
          if (!filePath) {
            await message(i18n.t("dialog:unsavedDocument.messageCopyPath"), {
              kind: "warning",
            });
            return;
          }

          const absolutePath = await resolveImagePath(imageSrc, filePath);
          if (absolutePath) {
            try {
              await navigator.clipboard.writeText(absolutePath);
              toast.success(i18n.t("dialog:toast.imagePathCopied"));
            } catch (error) {
              imageContextMenuError("Failed to copy path:", error);
              await message(i18n.t("dialog:toast.failedToCopyImagePath"), { kind: "error" });
            }
          }
          break;
        }

        case "revealInFinder": {
          if (!filePath) {
            await message(i18n.t("dialog:unsavedDocument.messageReveal"), {
              kind: "warning",
            });
            return;
          }

          const absolutePath = await resolveImagePath(imageSrc, filePath);
          if (absolutePath) {
            try {
              await revealItemInDir(absolutePath);
            } catch (error) {
              imageContextMenuError("Failed to reveal in file manager:", error);
              await message(i18n.t(revealFailedKey()), {
                kind: "error",
              });
            }
          }
          break;
        }
      }
    },
    [filePath, getEditorView]
  );

  return handleAction;
}
