/**
 * THE VERDICT VOCABULARY THE LEDGER SPEAKS.
 *
 * Every source decides for itself what a claim IS -- a call, an
 * intention, a position, somebody else's view -- and each writes its own
 * word for it. The ledger is where the words have to mean the same thing,
 * because the scoring gate is ONE gate.
 *
 * So the vocabulary is shared, and a source's own word is kept beside it
 * (`source_claim_kind`), so nothing is lost.
 *
 * WHY IT IS SHARED AND NOT A PER-SOURCE FIELD: two sources used the same
 * word for two opposite things. Telegram's `reported` is "the channel is
 * reporting ITS OWN action" -- a scorable call -- and KryptoSpace's
 * `reported` is "somebody ELSE's view" -- not a call at all. One word,
 * two meanings, and no way to exclude one without excluding the other.
 *
 * The KINDS:
 *
 *   forward       a call about the future -- SCORED
 *   reported      the SOURCE's own action, reported -- SCORED
 *   retrospective a call being GRADED about what happened -- not scored
 *   attributed    somebody ELSE's claim -- not scored
 *   plan          an intention, not a call -- not scored
 *   present       a position held RIGHT NOW -- not scored
 *   condition     a conditional claim -- not scored
 *   question      a question, not a claim -- not scored
 *
 * A source's own word that no map covers is KEPT as it is -- so a new
 * kind cannot silently vanish -- and it is not scored, because the ledger
 * scores the shared kinds and nothing else.
 */
const CLAIM_KINDS = {
  FORWARD: 'forward',
  REPORTED: 'reported',
  RETROSPECTIVE: 'retrospective',
  ATTRIBUTED: 'attributed',
  PLAN: 'plan',
  PRESENT: 'present',
  CONDITION: 'condition',
  QUESTION: 'question',
};

/**
 * The kinds the ledger SCORES.
 *
 * `reported` is in it because the claim is the source's own: the channel
 * wrote "I bought", and the claim is dated the day the post was written.
 */
const SCORED_CLAIM_KINDS = new Set([CLAIM_KINDS.FORWARD, CLAIM_KINDS.REPORTED]);

const SNAPSHOT_COLUMNS = [
  'source_file',
  'as_of_date',
  'sequence',
  'layout_type',
  'ocr_profile',
  'ocr_confidence',
  'parse_status',
  'issue_codes',
  'raw_lines',
  'gro_holdings_raw',
  'gro_holdings',
  'gro_suspicious_tickers',
  'gro_repair_notes',
  'gro_metrics_raw',
  'gro_metric_scalar',
  'gro_metric_1',
  'gro_metric_2',
  'gro_action_text_raw',
  'gro_action_text',
  'gro_actions',
  'gro_no_changes',
  'turbo_holdings_raw',
  'turbo_holdings',
  'turbo_suspicious_tickers',
  'turbo_repair_notes',
  'turbo_metrics_raw',
  'turbo_metric_scalar',
  'turbo_metric_1',
  'turbo_metric_2',
  'turbo_action_text_raw',
  'turbo_action_text',
  'turbo_actions',
  'turbo_no_changes',
  'bottom_line_raw',
  'bottom_line'
];

const POSITION_EVENT_COLUMNS = [
  'portfolio',
  'event_date',
  'sequence',
  'event_type',
  'ticker',
  'source_file',
  'previous_source_file',
  'action_context',
  'event_status',
  'repair_basis'
];

const PORTFOLIO_ACTION_COLUMNS = [
  'portfolio',
  'action_date',
  'sequence',
  'action_type',
  'ticker',
  'source_file',
  'action_context',
  'raw_fragment',
  'parsed_percent_text',
  'parsed_percent_value',
  'action_status',
  'parse_basis'
];

const POSITION_PERFORMANCE_COLUMNS = [
  'portfolio',
  'ticker',
  'entry_date',
  'entry_sequence',
  'entry_source_file',
  'entry_origin',
  'entry_action_type',
  'entry_sizing_method',
  'entry_weight_fraction',
  'current_weight_fraction',
  'entry_percent_text',
  'entry_percent_value',
  'adjustment_count',
  'adjustment_percent_total',
  'adjustment_last_date',
  'exit_date',
  'exit_sequence',
  'exit_source_file',
  'exit_action_type',
  'exit_percent_text',
  'exit_percent_value',
  'is_open',
  'mark_date',
  'entry_price_date',
  'exit_price_date',
  'mark_price_date',
  'price_source',
  'price_status',
  'entry_price',
  'exit_price',
  'mark_price',
  'return_pct',
  'lifecycle_status'
];

const POSITION_PERFORMANCE_SUMMARY_COLUMNS = [
  'portfolio',
  'as_of_date',
  'estimated_equity_index',
  'cash_weight',
  'invested_weight',
  'closed_positions',
  'open_positions',
  'baseline_positions',
  'explicit_weight_entries',
  'assumed_equal_weight_entries',
  'total_adjustments',
  'unpriced_positions',
  'review_rows',
  'price_status'
];

const WHITEBOARD_OBSERVATION_COLUMNS = [
  'source_file',
  'as_of_date',
  'sequence',
  'portfolio',
  'ocr_profile',
  'ocr_confidence',
  'parse_status',
  'issue_codes',
  'raw_lines',
  'metrics_raw',
  'metric_scalar',
  'metric_1',
  'metric_2',
  'action_text_raw',
  'action_text',
  'actions',
  'bottom_line_raw',
  'bottom_line'
];

const PORTFOLIO_PERFORMANCE_TIMESERIES_COLUMNS = [
  'portfolio',
  'as_of_date',
  'estimated_equity_index',
  'curve_status',
  'open_positions',
  'cash_weight',
  'weighted_exposure',
  'priced_positions',
  'unpriced_positions',
  'observed_metric_scalar',
  'observed_metric_1',
  'observed_metric_2',
  'whiteboard_source_file',
  'whiteboard_ocr_confidence',
  'whiteboard_metric_scalar',
  'whiteboard_metric_1',
  'whiteboard_metric_2',
  'whiteboard_action_text',
  'whiteboard_bottom_line'
];

const PERFORMANCE_REVIEW_COLUMNS = [
  'review_type',
  'portfolio',
  'ticker',
  'review_date',
  'sequence',
  'source_file',
  'related_file',
  'review_basis',
  'details'
];

const LOW_CONFIDENCE_THRESHOLD = 60;

const PREFILTER_PROFILE_DEFAULT = 'whiteboard';

// Sevcik trade-signal columns ---------------------------------------------
//
// The signal table's own shape. `evidence_text` is in it, and that is not
// decoration: a signal without the words it was read from cannot be
// checked, and an unchecked claim in a portfolio report is worth nothing.

const TRADE_SIGNAL_COLUMNS = [
  'video_id',
  'upload_date',
  'provider',
  'event_time_sec',
  'ticker',
  'action',
  'bias', 'claim_kind', 'confidence_label',
  'confidence_score',
  'entry_price',
  'target_price_low',
  'target_price_high',
  'stop_price',
  'horizon_text',
  'rationale',
  'evidence_text',
  'parser_version'
];

const TRADE_SIGNAL_DAILY_COLUMNS = [
  'upload_date',
  'video_id',
  'title',
  'provider',
  'signal_count',
  'bullish_count',
  'bearish_count',
  'neutral_count',
  'mixed_count',
  'unique_tickers',
  'avg_confidence',
  'high_confidence_count',
  'signals_with_entry',
  'signals_with_target',
  'tickers'
];

const TRADE_SIGNAL_TICKER_COLUMNS = [
  'ticker',
  'signal_count',
  'bullish_count',
  'bearish_count',
  'neutral_count',
  'mixed_count',
  'video_count',
  'first_date',
  'last_date',
  'avg_confidence',
  'max_confidence',
  'high_confidence_count',
  'signals_with_entry',
  'signals_with_target',
  'avg_entry_price',
  'avg_target_price',
  'bullish_ratio'
];

// The SETUPS -- what the speaker is talking about.
//
// A setup is not a signal. The speaker does not disclose positions; he
// describes setups and ideas. So the columns are the LIFECYCLE of a
// setup, not a trade's entry and target.
const SEVCIK_SETUP_COLUMNS = [
  'video_id',
  'upload_date',
  'provider',
  'ticker',
  'spoken_name',
  'state',
  'states',
  'mentions',
  'event_time_sec',
  'certainty_level',
  'certainty_confidence',
  'certainty_marker',
  'probability',
  'direction_uncertain',
  'still_running',
  'invalidated',
  'worked', 'failed', 'claim_kind', 'bias', 'is_prediction', 'evidence_text',
  'parser_version'
];

// One row per stream -- how many setups it carried, and what became of
// them.
const SEVCIK_SETUP_DAILY_COLUMNS = [
  'upload_date',
  'video_id',
  'title',
  'provider',
  'setup_count',
  'tickers',
  'new_count',
  'running_count',
  'worked_count',
  'failed_count',
  'invalidated_count',
  'still_running_count',
  'avg_certainty',
  'high_certainty_count',
  'conditional_count',
  'direction_uncertain_count'
];

// One row per ticker -- how this source has talked about this name.
const SEVCIK_SETUP_TICKER_COLUMNS = [
  'ticker',
  'spoken_name',
  'setup_count',
  'video_count',
  'first_date',
  'last_date',
  'worked_count',
  'failed_count',
  'invalidated_count',
  'still_running_count',
  'avg_certainty',
  'high_certainty_count',
  'conditional_count',
  'even_count',
  'low_certainty_count',
  'direction_uncertain_count',
  'mentions'
];

// The O'Connell source: a paid newsletter read as documents.
//
// A SETUP is what the author said he was watching -- a ticker, a kind of
// setup, a direction where he states one, and his thesis. A POSITION is
// what he HELD -- a lot, with its entry date, size, stop, risk and
// R-multiple target. They are different record types and they are
// written to different files.
const OCONNELL_SETUP_COLUMNS = [
  'doc_id',
  'source_date',
  'ticker',
  'setup_label',
  'setup_kind',
  'direction',
  'section',
  'evidence_page',
  'evidence_quality',
  'thesis',
  'evidence_text'
];

const OCONNELL_POSITION_COLUMNS = [
  'doc_id',
  'source_date',
  'instrument',
  'ticker',
  'contract',
  'setup_label',
  'entry_date',
  'trade_length_days',
  'cost_basis',
  'price',
  'gain_loss_pct',
  'size_stars',
  'stop_price',
  'risk_pct',
  'r2_price',
  'sma20',
  'sma50',
  'beta',
  'delta',
  'change_pct',
  'underlying_change_pct',
  'option_change_pct',
  'exits',
  'exit_price'
];

const OCONNELL_DAILY_COLUMNS = [
  'source_date',
  'setups',
  'equity_positions',
  'option_positions',
  'distinct_tickers',
  'cash_pct',
  'invested_pct',
  'trend_model',
  'win_rate_stock_pct',
  'win_rate_options_pct'
];

const OCONNELL_TICKER_COLUMNS = [
  'ticker',
  'setups',
  'long_setups',
  'short_setups',
  'position_rows',
  'equity_lots',
  'option_lots',
  'first_seen',
  'last_seen',
  'average_gain_loss_pct',
  'average_risk_pct'
];

module.exports = {
  CLAIM_KINDS,
  LOW_CONFIDENCE_THRESHOLD,
  OCONNELL_DAILY_COLUMNS,
  OCONNELL_POSITION_COLUMNS,
  OCONNELL_SETUP_COLUMNS,
  OCONNELL_TICKER_COLUMNS,
  PREFILTER_PROFILE_DEFAULT,
  PORTFOLIO_ACTION_COLUMNS,
  PERFORMANCE_REVIEW_COLUMNS,
  PORTFOLIO_PERFORMANCE_TIMESERIES_COLUMNS,
  POSITION_EVENT_COLUMNS,
  POSITION_PERFORMANCE_COLUMNS,
  POSITION_PERFORMANCE_SUMMARY_COLUMNS,
  SCORED_CLAIM_KINDS,
  SEVCIK_SETUP_COLUMNS,
  SEVCIK_SETUP_DAILY_COLUMNS,
  SEVCIK_SETUP_TICKER_COLUMNS,
  SNAPSHOT_COLUMNS,
  TRADE_SIGNAL_COLUMNS,
  TRADE_SIGNAL_DAILY_COLUMNS,
  TRADE_SIGNAL_TICKER_COLUMNS,
  WHITEBOARD_OBSERVATION_COLUMNS
};
