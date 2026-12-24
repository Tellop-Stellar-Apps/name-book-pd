"use client"

import * as React from "react"
import { CalendarIcon } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { getLocale, t } from "@/lib/i18n"
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover"

const DATE_ORDERS = Object.freeze({ en: "mdy", ja: "ymd", ko: "ymd", "zh-Hans": "ymd" })
const DATE_MARKS = Object.freeze({ en: "/", ja: "/", "zh-Hans": "/" })
const DATE_TEXTS = Object.freeze({
  dmy: /^(\d{2})([./-])(\d{2})\2(\d{4})$/,
  mdy: /^(\d{2})([/-])(\d{2})\2(\d{4})$/,
  ymd: /^(\d{4})([./-])(\d{2})\2(\d{2})$/,
})
function dateShape(locale) {
  return {
    order: Object.hasOwn(DATE_ORDERS, locale) ? DATE_ORDERS[locale] : "dmy",
    mark: Object.hasOwn(DATE_MARKS, locale) ? DATE_MARKS[locale] : ".",
  }
}
function dateParts(parts, locale) {
  const { order, mark } = dateShape(locale)
  return [...order].map(letter => parts[letter]).join(mark)
}
function dateWords(text, locale = getLocale()) {
  const english = t("ui.dateHint", "en")
  if (typeof text !== "string" || !text.includes(english)) return text
  const [m, d, y] = english.split("/")
  return y ? text.replace(english, dateParts({ m, d, y }, locale)) : text
}
function parseDateText(text, locale = getLocale()) {
  const dots = DATE_TEXTS.dmy.exec(text)?.[2] === "."
  const order = dots ? "dmy" : dateShape(locale).order
  const match = DATE_TEXTS[order].exec(text)
  if (!match) return null
  const [day, month, year] = ["d", "m", "y"].map(letter => Number([match[1], match[3], match[4]][order.indexOf(letter)]))
  if (year < 1) return null
  if (order === "dmy" && match[2] === "/" && day <= 12 && day !== month &&
      t("ui.dateHint", locale) === t("ui.dateHint", "en")) return null
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}
function dateText(value, locale = getLocale()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) return ""
  const [y, m, d] = value.split("-")
  return dateParts({ y, m, d }, locale)
}
function useDateText(value, locale = getLocale()) {
  const [draft, setDraft] = React.useState(() => ({ text: dateText(value, locale), locale }))
  const date = parseDateText(draft.text, draft.locale)
  const text = date && draft.locale !== locale ? dateText(date, locale) : draft.text
  return [text, next => setDraft({ text: next, locale }), date]
}
function calendarDate(value, locale) {
  if (!parseDateText(dateText(value, locale), locale)) return undefined
  const [year, month, day] = value.split("-").map(Number)
  const date = new Date(0)
  date.setFullYear(year, month - 1, day)
  date.setHours(12, 0, 0, 0)
  return date
}

// onSave(ISO date) must resolve to the exact persisted ISO date (not a success flag).
// Writes are serialized; while one runs, only the latest submitted date is queued.
// A value matching one of the last 64 submissions is an own-save acknowledgment.
// Change resetKey to replace a record even when its date matches a recent submission;
// otherwise an unmatched value replaces the draft. Older evicted echoes need parent ordering.
// words comes from the app's i18n; calendarLocale is Calendar's date-fns locale.
/**
 * @param {{ value?: string, onSave: (date: string) => string | Promise<string>,
 *   label: string, words: { choose: string, invalid: string, failed: string, saved: string },
 *   calendarLocale?: import("date-fns").Locale, resetKey?: unknown, id?: string,
 *   disabled?: boolean, className?: string }} props
 */
function DateField({ value, onSave, label, words, calendarLocale, locale = getLocale(), resetKey, id, disabled = false, className }) {
  const [text, setText, parsed] = useDateText(value, locale)
  const invalid = dateWords(words.invalid, locale)
  const [message, setMessage] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const confirmed = React.useRef(value)
  const revision = React.useRef(0)
  const request = React.useRef(0)
  const generation = React.useRef(0)
  const running = React.useRef(null)
  const queued = React.useRef(null)
  const acknowledgments = React.useRef([])
  const observed = React.useRef({ value, resetKey })
  const mounted = React.useRef(true)
  const inputId = React.useId()
  const fieldId = id ?? inputId
  React.useEffect(() => {
    const reset = observed.current.resetKey !== resetKey
    const changed = observed.current.value !== value
    observed.current = { value, resetKey }
    if (!reset && (!changed || acknowledgments.current.some(entry => entry.date === value))) return
    confirmed.current = value
    revision.current++
    request.current++
    generation.current++
    queued.current = null
    setBusy(Boolean(running.current))
    setText(dateText(value, locale))
    setMessage("")
  }, [value, resetKey])
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      generation.current++
      queued.current = null
    }
  }, [])
  async function persist(job) {
    running.current = job
    acknowledgments.current = [...acknowledgments.current.filter(entry => entry.date !== job.date), { date: job.date, token: job.token }].slice(-64)
    try {
      const answer = await job.onSave(job.date)
      if (!mounted.current || job.generation !== generation.current) return
      if (answer === job.date) confirmed.current = job.date
      if (job.token !== request.current || job.edit !== revision.current) return
      setMessage(answer === job.date ? job.words.saved : job.words.failed)
    } catch {
      if (mounted.current && job.generation === generation.current && job.token === request.current && job.edit === revision.current) setMessage(job.words.failed)
    } finally {
      running.current = null
      if (mounted.current) {
        const next = queued.current
        queued.current = null
        if (next) void persist(next)
        else setBusy(false)
      }
    }
  }
  function save(next) {
    const pending = queued.current ?? running.current
    if (disabled || !next || (next === confirmed.current && !pending) || (pending?.date === next && pending.generation === generation.current)) return
    const job = { date: next, token: ++request.current, edit: revision.current, generation: generation.current, onSave, words }
    // One running write, one queued intent and a fixed-size echo ledger: none grow with typing.
    setBusy(true)
    setMessage("")
    if (running.current) queued.current = job
    else void persist(job)
  }
  function finish() {
    if (!parsed) { setMessage(invalid); return }
    void save(parsed)
  }
  return (
    <div className={className} data-slot="date-field" aria-busy={busy}>
      <label htmlFor={fieldId}>{label}</label>
      <div className="flex items-center gap-2">
        <Input id={fieldId} type="text" inputMode="numeric" placeholder={dateWords(t("ui.dateHint", locale), locale)}
          value={text} disabled={disabled} aria-invalid={message === invalid}
          aria-describedby={`${fieldId}-status`}
          onChange={event => { revision.current++; setText(event.target.value); setMessage("") }}
          onBlur={finish} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); finish() } }} />
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<Button type="button" variant="outline" size="icon" disabled={disabled} aria-label={words.choose} />}>
            <CalendarIcon />
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0">
            <Calendar mode="single" locale={calendarLocale} selected={calendarDate(parsed, locale)}
              defaultMonth={calendarDate(parsed, locale)} onSelect={date => {
                if (!date) return
                const nextText = dateText(`${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`, locale)
                const next = parseDateText(nextText, locale)
                if (!next) return
                revision.current++
                setText(nextText)
                setMessage("")
                setOpen(false)
                void save(next)
              }} />
          </PopoverContent>
        </Popover>
      </div>
      <p id={`${fieldId}-status`} role="status">{message}</p>
    </div>
  )
}

export { DateField, dateText, dateWords, parseDateText, useDateText }
