import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'

export interface SearchableSelectOption {
  value: string
  label: string
  disabled?: boolean
  searchText?: string
}

export interface SearchableSelectProps {
  id?: string
  name?: string
  value: string
  onChange: (value: string) => void
  options: SearchableSelectOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  disabled?: boolean
  required?: boolean
  allowClear?: boolean
  clearValue?: string
  searchThreshold?: number
  className?: string
  ariaLabel?: string
  ariaRequired?: boolean | 'true' | 'false'
  theme?: 'dark' | 'light' | 'auto'
  testId?: string
}

/**
 * Reusable Select / Searchable Dropdown component.
 * - Renders a standard native <select> when options.length <= searchThreshold (default 10),
 *   retaining existing appearance and form semantics for small lists.
 * - Automatically upgrades to an accessible, keyboard-navigable, mobile-friendly
 *   searchable dropdown when options.length > searchThreshold.
 */
export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  id,
  name,
  value,
  onChange,
  options,
  placeholder = 'Select an option...',
  searchPlaceholder = 'Search options...',
  emptyMessage = 'No matching options found.',
  disabled = false,
  required = false,
  allowClear,
  clearValue = '',
  searchThreshold = 10,
  className = '',
  ariaLabel,
  ariaRequired,
  theme = 'dark',
  testId
}) => {
  const reactId = useId()
  const baseId = id || `searchable-select-${reactId}`
  const listboxId = `${baseId}-listbox`

  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState<number>(-1)

  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const isSearchable = options.length > searchThreshold

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  )

  const hasClearableOption = useMemo(() => {
    if (allowClear === false) return false
    if (allowClear === true) return true
    return options.some((opt) => opt.value === clearValue)
  }, [allowClear, options, clearValue])

  const showClearButton =
    !disabled && hasClearableOption && value !== clearValue && value !== ''

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return options
    return options.filter((opt) => {
      const target = `${opt.label} ${opt.searchText || ''}`.toLowerCase()
      return target.includes(q)
    })
  }, [options, searchQuery])

  // Keep active highlight valid as filtered options change
  useEffect(() => {
    if (!isOpen) return
    if (filteredOptions.length === 0) {
      setActiveIndex(-1)
      return
    }
    const selectedIdx = filteredOptions.findIndex((o) => o.value === value && !o.disabled)
    if (selectedIdx >= 0) {
      setActiveIndex(selectedIdx)
    } else {
      const firstEnabled = filteredOptions.findIndex((o) => !o.disabled)
      setActiveIndex(firstEnabled)
    }
  }, [isOpen, filteredOptions, value])

  // Focus search input when opening
  useEffect(() => {
    if (isOpen && isSearchable) {
      const frame = requestAnimationFrame(() => {
        searchInputRef.current?.focus()
      })
      return () => cancelAnimationFrame(frame)
    }
  }, [isOpen, isSearchable])

  // Scroll highlighted option into view
  useEffect(() => {
    if (!isOpen || activeIndex < 0) return
    const el = optionRefs.current[activeIndex]
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [isOpen, activeIndex])

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
        setSearchQuery('')
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [isOpen])

  // Small lists (<= 10 options): retain native <select> appearance and semantics
  if (!isSearchable) {
    return (
      <select
        id={id}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        required={required}
        aria-label={ariaLabel}
        aria-required={ariaRequired}
        data-testid={testId}
        className={className}
      >
        {options.map((opt) => (
          <option key={`${opt.value}-${opt.label}`} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
    )
  }

  const closeDropdown = (restoreFocus = false) => {
    setIsOpen(false)
    setSearchQuery('')
    if (restoreFocus) {
      triggerRef.current?.focus()
    }
  }

  const selectOption = (opt: SearchableSelectOption) => {
    if (opt.disabled) return
    onChange(opt.value)
    closeDropdown(true)
  }

  const moveActive = (delta: 1 | -1) => {
    if (filteredOptions.length === 0) return
    let next = activeIndex
    for (let step = 0; step < filteredOptions.length; step++) {
      if (next < 0) {
        next = delta === 1 ? 0 : filteredOptions.length - 1
      } else {
        next = (next + delta + filteredOptions.length) % filteredOptions.length
      }
      if (!filteredOptions[next]?.disabled) {
        setActiveIndex(next)
        return
      }
    }
  }

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setIsOpen(true)
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault()
      closeDropdown(true)
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      setSearchQuery(e.key)
      setIsOpen(true)
    }
  }

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      moveActive(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      moveActive(-1)
    } else if (e.key === 'Home') {
      e.preventDefault()
      const first = filteredOptions.findIndex((o) => !o.disabled)
      if (first >= 0) setActiveIndex(first)
    } else if (e.key === 'End') {
      e.preventDefault()
      for (let i = filteredOptions.length - 1; i >= 0; i--) {
        if (!filteredOptions[i].disabled) {
          setActiveIndex(i)
          break
        }
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (activeIndex >= 0 && filteredOptions[activeIndex]) {
        selectOption(filteredOptions[activeIndex])
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeDropdown(true)
    } else if (e.key === 'Tab') {
      closeDropdown(false)
    }
  }

  const isLight = theme === 'light'
  const isAuto = theme === 'auto'

  const popoverSurfaceClass = isLight
    ? 'bg-white border-slate-300 text-slate-900 shadow-xl'
    : isAuto
    ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 shadow-xl'
    : 'bg-slate-900 border-slate-700 text-slate-100 shadow-2xl'

  const searchInputClass = isLight
    ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600'
    : isAuto
    ? 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:border-emerald-500'
    : 'bg-slate-950 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'

  const optionHoverClass = isLight
    ? 'hover:bg-emerald-50 text-slate-800'
    : isAuto
    ? 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
    : 'hover:bg-slate-800 text-slate-200'

  const optionActiveClass = isLight
    ? 'bg-emerald-100 text-emerald-950'
    : isAuto
    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-900 dark:text-emerald-200'
    : 'bg-emerald-950/70 text-emerald-200'

  return (
    <div
      ref={containerRef}
      className="relative w-full"
      data-searchable-select="true"
      data-testid={testId ? `${testId}-container` : undefined}
    >
      {/* Hidden native input for standard HTML form validation when required is set */}
      {required && (
        <input
          type="text"
          name={name}
          value={value}
          onChange={() => {}}
          required={required}
          disabled={disabled}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only pointer-events-none"
          style={{ position: 'absolute', bottom: 0, left: '50%', width: 1, height: 1, opacity: 0 }}
        />
      )}

      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-label={ariaLabel}
        aria-required={ariaRequired ?? (required ? 'true' : undefined)}
        disabled={disabled}
        data-testid={testId}
        onClick={() => {
          if (!disabled) {
            setIsOpen((prev) => {
              if (prev) setSearchQuery('')
              return !prev
            })
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`${className} flex items-center justify-between gap-2 text-left cursor-pointer disabled:cursor-not-allowed`}
      >
        <span className="truncate flex-1">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {showClearButton && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear selection"
              onClick={(e) => {
                e.stopPropagation()
                onChange(clearValue)
              }}
              className="p-0.5 rounded hover:bg-slate-500/20 text-slate-400 hover:text-slate-200 transition"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {isOpen && !disabled && (
        <div
          className={`absolute left-0 right-0 mt-1.5 rounded-xl border z-50 overflow-hidden ${popoverSurfaceClass}`}
          style={{ minWidth: '220px' }}
        >
          {/* Search Header */}
          <div className="p-2 border-b border-slate-700/40">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                role="searchbox"
                aria-label={ariaLabel ? `Search ${ariaLabel}` : 'Search options'}
                aria-controls={listboxId}
                aria-activedescendant={
                  activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={searchPlaceholder}
                className={`w-full pl-8 pr-7 py-2 sm:py-1.5 rounded-lg border text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 ${searchInputClass}`}
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchQuery('')
                    searchInputRef.current?.focus()
                  }}
                  className="absolute right-2 p-0.5 text-slate-400 hover:text-slate-200 rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Options List */}
          <div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel || 'Options'}
            className="max-h-60 overflow-y-auto py-1 divide-y divide-slate-800/20"
          >
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400 italic">
                {emptyMessage}
              </div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = opt.value === value
                const isActive = idx === activeIndex
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el
                    }}
                    id={`${listboxId}-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onMouseEnter={() => !opt.disabled && setActiveIndex(idx)}
                    onClick={() => selectOption(opt)}
                    className={`w-full px-3 py-2.5 sm:py-2 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-h-[40px] sm:min-h-[34px] ${
                      isActive ? optionActiveClass : optionHoverClass
                    } ${isSelected ? 'font-bold' : 'font-normal'}`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
