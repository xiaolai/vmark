// Unit tests for the RFC 3339 shape gate that guards ledger timestamp parsing.

use super::{is_rfc3339_shape, parse_rfc3339};

const SHAPE_ERROR: &str = "not an RFC 3339 date-time";

#[test]
fn unicode_minus_offset_is_rejected_as_bad_shape() {
    let text = "2099-01-01T12:00:00\u{2212}05:00";
    assert!(!is_rfc3339_shape(text));
    assert_eq!(parse_rfc3339(text), Err(SHAPE_ERROR.to_string()));
}

#[test]
fn ascii_offset_signs_and_zulu_parse_to_the_expected_instant() {
    let zulu: jiff::Timestamp = "2099-01-01T12:00:00Z".parse().unwrap();
    assert_eq!(parse_rfc3339("2099-01-01T12:00:00Z").unwrap(), zulu);
    assert_eq!(parse_rfc3339("2099-01-01T12:00:00z").unwrap(), zulu);
    assert_eq!(parse_rfc3339("2099-01-01T12:00:00+00:00").unwrap(), zulu);
    assert_eq!(parse_rfc3339("2099-01-01T14:30:00+02:30").unwrap(), zulu);
    assert_eq!(parse_rfc3339("2099-01-01T07:00:00-05:00").unwrap(), zulu);
    assert_eq!(
        parse_rfc3339("2099-01-01T12:00:00.123+00:00").unwrap(),
        "2099-01-01T12:00:00.123Z"
            .parse::<jiff::Timestamp>()
            .unwrap()
    );
}

#[test]
fn leap_second_clamps_to_the_same_minutes_fifty_ninth_second() {
    let leap = parse_rfc3339("1998-12-31T23:59:60Z").unwrap();
    assert_eq!(leap, parse_rfc3339("1998-12-31T23:59:59Z").unwrap());
    assert_eq!(leap, parse_rfc3339("1998-12-31T23:59:60+00:00").unwrap());
    assert!(leap < parse_rfc3339("1999-01-01T00:00:00Z").unwrap());
}

#[test]
fn leap_second_fraction_stays_with_the_clamped_second() {
    let leap = parse_rfc3339("2016-12-31T23:59:60.5Z").unwrap();
    assert_eq!(leap, parse_rfc3339("2016-12-31T23:59:59.5Z").unwrap());
    // Fractional digits past nanosecond precision still truncate.
    assert_eq!(
        parse_rfc3339("2016-12-31T23:59:60.5000000001Z").unwrap(),
        leap
    );
    assert!(leap < parse_rfc3339("2017-01-01T00:00:00Z").unwrap());
}

#[test]
fn out_of_range_time_components_are_rejected() {
    for bad in [
        "1998-12-31T23:59:61Z",
        "1998-12-31T23:60:00Z",
        "1998-12-31T24:00:00Z",
    ] {
        assert!(parse_rfc3339(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn malformed_offsets_are_rejected_as_bad_shape() {
    for bad in [
        "2099-01-01T12:00:00",
        "2099-01-01T12:00:00+2400",
        "2099-01-01T12:00:00+24:00",
        "2099-01-01T12:00:00+12:60",
        "2099-01-01T12:00:00+12:0",
        "2099-01-01T12:00:00+123:00",
        "2099-01-01T12:00:00+",
        "2099-01-01T12:00:00+12:00Z",
    ] {
        assert_eq!(parse_rfc3339(bad), Err(SHAPE_ERROR.to_string()), "{bad:?}");
    }
}

#[test]
fn multibyte_input_near_fixed_offsets_is_rejected_without_panicking() {
    for bad in [
        "2099-01-01T12:00:00\u{2212}05:00",
        "2099-01-01T12:00:\u{2212}0Z",
        "2099-01-01T12:00:00.\u{2212}Z",
        "2099-01-01T12:00:00+\u{2212}\u{2212}:00",
        "2099-01-01T12:00:00\u{2212}",
        "\u{2212}",
    ] {
        assert_eq!(parse_rfc3339(bad), Err(SHAPE_ERROR.to_string()), "{bad:?}");
    }
}
