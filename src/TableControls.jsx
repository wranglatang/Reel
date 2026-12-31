import React, { useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { columns, defaultSort } from '../server/table.js'

const fmt = (n) => n.toLocaleString('en-GB')
const sizes = [25, 50, 100, 250, 'all']

// Only store display preferences. Search terms and viewer names stay in memory.
export function useTable(page, context, variant = '') {
  const storageKey = 'reel.table.' + (variant ? variant + '.' : '') + page
  const fields = columns[page].filter(([key]) => variant !== 'personal' || key !== 'user')
  const options = variant === 'recent' ? [8, ...sizes] : sizes
  const [preferences, setPreferences] = useState(() => {
    let saved
    try {
      saved = JSON.parse(localStorage.getItem(storageKey))
    } catch {}
    const [sort, order] = defaultSort[page]
    return {
      limit: options.includes(saved?.limit) ? saved.limit : options[0],
      sort: fields.some(([k]) => k === saved?.sort) ? saved.sort : sort,
      order: ['asc', 'desc'].includes(saved?.order) ? saved.order : order,
    }
  })
  const [cursor, setCursor] = useState({ context, offset: 0 })
  function change(next) {
    setPreferences(next)
    setCursor({ context, offset: 0 })
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {}
  }
  const { limit, sort, order } = preferences
  const offset = context === cursor.context ? cursor.offset : 0
  // Clear stale page positions if a search, filter or date range changed.
  if (context !== cursor.context) setCursor({ context, offset: 0 })
  return {
    page,
    fields,
    options,
    variant,
    params: { layout: 'table', limit, sort, order, offset },
    resize: (limit) => change({ ...preferences, limit: limit === 'all' ? 'all' : Number(limit) }),
    sortBy: (key) =>
      change({ ...preferences, sort: key, order: key === sort && order === 'asc' ? 'desc' : 'asc' }),
    jump: (target, offset) => {
      setCursor({ context, offset })
      if (variant) target.closest('.tablecard')?.scrollIntoView({ block: 'start' })
      else window.scrollTo(0, 0)
    },
  }
}

export function PageSize({ table }) {
  const { params, options, fields, resize, sortBy, variant } = table
  return (
    <>
      <label className="page-size">
        Rows
        <select aria-label="Rows per page" value={params.limit} onChange={(e) => resize(e.target.value)}>
          {options.map((n) => (
            <option key={n} value={n}>
              {n === 'all' ? 'All' : n}
            </option>
          ))}
        </select>
      </label>
      {(variant === 'personal' || table.page === 'viewers') && (
        <label className="mobile-sort">
          Sort
          <select aria-label="Sort by" value={params.sort} onChange={(e) => sortBy(e.target.value)}>
            {fields.map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          <button
            aria-label={params.order === 'asc' ? 'Sort descending' : 'Sort ascending'}
            onClick={() => sortBy(params.sort)}
          >
            {params.order === 'asc' ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
          </button>
        </label>
      )}
    </>
  )
}
export function SortButton({ table, field }) {
  const [key, label] = field
  const active = table.params.sort === key
  const asc = table.params.order === 'asc'
  const Icon = active ? (asc ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <button
      className={'sort-button' + (active ? ' active' : '')}
      onClick={() => table.sortBy(key)}
      title={'Sort ' + label.toLowerCase() + (active && asc ? ' descending' : ' ascending')}
    >
      {label}
      <Icon aria-hidden="true" size={13} />
    </button>
  )
}
export function sortDirection(table, key) {
  if (table.params.sort === key) return table.params.order === 'asc' ? 'ascending' : 'descending'
}
export function Headings({ table }) {
  return (
    <thead>
      <tr>
        {table.fields.map((field) => (
          <th key={field[0]} scope="col" aria-sort={sortDirection(table, field[0])}>
            <SortButton table={table} field={field} />
          </th>
        ))}
      </tr>
    </thead>
  )
}

export function Pagination({ table, data }) {
  if (!data?.total) return null
  const { offset, limit, total, items } = data
  const all = table.params.limit === 'all'
  return (
    <footer>
      <span>
        {all ? 'All ' + fmt(total) : fmt(offset + 1) + '–' + fmt(offset + items.length) + ' of ' + fmt(total)}
      </span>
      {limit >= 50 && (
        <button
          className="to-top"
          aria-label="Back to top"
          onClick={(e) => e.currentTarget.closest('.tablecard').scrollIntoView()}
        >
          <ArrowUp size={16} />
          Top
        </button>
      )}
      {!all && (
        <>
          <button
            disabled={!offset}
            onClick={(e) => table.jump(e.currentTarget, Math.max(0, offset - limit))}
            aria-label="Previous page"
          >
            <ChevronLeft />
          </button>
          <button
            aria-label="Next page"
            disabled={offset + limit >= total}
            onClick={(e) => table.jump(e.currentTarget, offset + limit)}
          >
            <ChevronRight />
          </button>
        </>
      )}
    </footer>
  )
}

// Use the browser's normal page scrollbar even for years of activity. Rows
// have a uniform height at each breakpoint. Measure again on layout changes.
export function TableBody({ rows, span, children }) {
  const ref = useRef()
  const long = rows.length > 500
  const [view, setView] = useState({ start: 0, end: 75, height: 65 })
  useLayoutEffect(() => {
    if (!long) return
    const body = ref.current
    function measure() {
      const sample = body.querySelector('tr:not(.spacer)')
      if (!sample) return
      const height = sample.getBoundingClientRect().height
      if (!height) return
      const top = -body.getBoundingClientRect().top
      const start = Math.max(0, Math.min(rows.length - 1, Math.floor(top / height)) - 20)
      const end = Math.min(rows.length, start + Math.ceil(window.innerHeight / height) + 45)
      setView((v) => (v.start === start && v.end === end && v.height === height ? v : { start, end, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(body.closest('table'))
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [rows, long])
  const start = long && view.start < rows.length ? view.start : 0
  const end = long ? Math.min(rows.length, Math.max(start + 1, view.end)) : rows.length
  const spacer = (count) =>
    count > 0 ? (
      <tr aria-hidden="true" className="spacer" style={{ height: view.height * count }}>
        <td colSpan={span} />
      </tr>
    ) : null
  return (
    <tbody ref={ref}>
      {spacer(start)}
      {rows.slice(start, end).map((row, index) => children(row, start + index))}
      {spacer(rows.length - end)}
    </tbody>
  )
}
