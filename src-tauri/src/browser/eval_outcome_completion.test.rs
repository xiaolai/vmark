//! Tests for `eval_outcome.rs`'s completion classifier and sink settle: the
//! precedence of a WebKit error over the value, the size bound's boundary, and
//! that a never-fired handler is a (indeterminate) timeout.

use super::*;

fn string(utf16_len: usize) -> CompletionValue<&'static str> {
    CompletionValue::String {
        utf16_len,
        value: "{\"ok\":true}",
    }
}

#[test]
fn an_error_wins_and_the_value_is_never_inspected() {
    let outcome = classify_completion::<&str>(Some("boom (line 1)".into()), || {
        panic!("the value must not be read when WebKit reported an error")
    });
    assert_eq!(
        outcome,
        Err(EvalFailure::ScriptError("boom (line 1)".into()))
    );
}

#[test]
fn nil_is_no_value() {
    assert_eq!(
        classify_completion::<&str>(None, || CompletionValue::Absent),
        Err(EvalFailure::NoValue)
    );
}

#[test]
fn a_non_string_is_the_named_script_error() {
    assert_eq!(
        classify_completion::<&str>(None, || CompletionValue::NonString),
        Err(EvalFailure::non_string())
    );
}

#[test]
fn a_string_is_accepted_as_the_value_that_was_measured() {
    assert_eq!(
        classify_completion(None, || string(11)),
        Ok("{\"ok\":true}")
    );
    // The empty string is a value, not "no value".
    assert_eq!(classify_completion(None, || string(0)), Ok("{\"ok\":true}"));
}

#[test]
fn the_size_bound_is_inclusive_at_the_max() {
    assert!(classify_completion(None, || string(MAX_EVAL_RESULT_UTF16)).is_ok());
    assert_eq!(
        classify_completion(None, || string(MAX_EVAL_RESULT_UTF16 + 1)),
        Err(EvalFailure::TooLarge)
    );
    assert_eq!(
        classify_completion(None, || string(usize::MAX)),
        Err(EvalFailure::TooLarge)
    );
}

#[test]
fn a_settled_sink_passes_through() {
    assert_eq!(settle_eval_sink(Some(Ok("r".into()))), Ok("r".to_string()));
    assert_eq!(
        settle_eval_sink(Some(Err(EvalFailure::NoValue))),
        Err(EvalFailure::NoValue)
    );
}

#[test]
fn an_empty_sink_is_a_timeout_never_a_value() {
    assert_eq!(settle_eval_sink(None), Err(EvalFailure::Timeout));
}
