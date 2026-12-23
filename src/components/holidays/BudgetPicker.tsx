import { useId, useRef } from "react";
import { TENURES, formatINR } from "@/lib/emi-calculator";
import { BUDGET_PRESETS, budgetAnswer, cleanAmount, parseAmount, validBudget } from "@/lib/holiday-discovery";
import { trackHolidayBudgetSearch } from "@/lib/analytics";
import { Glide } from "../journey/Controls";
import "./holidays.css";

const terms = TENURES.map(t => [t, String(t)] as const);

type Props = {
  raw: string; months: number; source: "homepage" | "holidays";
  update: (next: { raw?: string; months?: number }) => void;
};

/** Monthly budget for the whole trip plus a visible tenure. Shared by home and /holidays. */
export default function BudgetPicker({ raw, months, update, source }: Props) {
  const id = useId();
  const budget = parseAmount(raw), valid = validBudget(budget);
  const last = useRef("");
  // Only a visitor's own change is measured, and only as counts.
  function measure(nextRaw = raw, nextMonths = months) {
    const value = parseAmount(nextRaw), key = value + "-" + nextMonths;
    if (!validBudget(value) || last.current === key) return;
    last.current = key;
    trackHolidayBudgetSearch({ source_type: source, tenure: nextMonths, match_count: budgetAnswer(value, nextMonths).matches.length });
  }
  return <div className="sk-budget">
    <label htmlFor={id} className="sk-budget-field">
      <span>Monthly budget <small>for the whole trip</small></span>
      <span className="sk-budget-input"><b aria-hidden="true">₹</b>
        <input id={id} type="text" inputMode="numeric" autoComplete="off" value={raw} placeholder="Amount"
          aria-invalid={!valid} aria-describedby={!valid ? id + "-hint" : undefined}
          onChange={e => update({ raw: cleanAmount(e.target.value) })} onBlur={() => measure()} />
        <i aria-hidden="true">/ month</i>
      </span>
    </label>
    {!valid && <p id={id + "-hint"} role="status" className="sk-budget-hint">Enter whole rupees up to ₹1,70,000 a month.</p>}
    <div className="sk-presets" role="group" aria-label="Quick monthly budgets">
      {BUDGET_PRESETS.map(v => <button key={v} type="button" className="sk-choice" aria-pressed={budget === v}
        onClick={() => { update({ raw: String(v) }); measure(String(v)); }}>{formatINR(v)}</button>)}
    </div>
    <div className="sk-term">
      <p>Pay over <b>{months} months</b></p>
      <Glide options={terms} current={months} label="Tenure in months" select={t => { update({ months: t }); measure(raw, t); }} />
    </div>
  </div>;
}
