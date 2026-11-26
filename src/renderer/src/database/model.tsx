// Small helpers shared by the database views: labels, icons, value formatting.

import type { CalculationKind, FilterOp, OptionColor, PropertyDef, PropertyType, PropertyValue, SelectOption } from '@shared/types'
import {
  ArrowUpRight,
  Calendar,
  CheckSquare,
  CircleDot,
  Clock,
  Hash,
  Link,
  List,
  Loader,
  Sigma,
  Text,
  Type
} from 'lucide-react'

export const TYPE_LABEL: Record<PropertyType, string> = {
  title: 'Title',
  text: 'Text',
  number: 'Number',
  url: 'URL',
  select: 'Select',
  multiSelect: 'Multi-select',
  status: 'Status',
  date: 'Date',
  checkbox: 'Checkbox',
  relation: 'Relation',
  createdTime: 'Created time',
  editedTime: 'Last edited time',
  calculation: 'Calculation'
}

/** Types that can be added from the "+" column, in Notion's order. */
export const ADDABLE: PropertyType[] = [
  'text',
  'number',
  'select',
  'multiSelect',
  'status',
  'date',
  'checkbox',
  'url',
  'relation',
  'calculation',
  'createdTime',
  'editedTime'
]

export const CALCULATIONS: { kind: CalculationKind; label: string }[] = [
  { kind: 'checkedShare', label: 'Progress (share of checkboxes ticked)' },
  { kind: 'checkedCount', label: 'Number of checkboxes ticked' },
  { kind: 'relationCount', label: 'Number of linked pages' }
]

export const COLORS: OptionColor[] = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']

export function TypeIcon({ type, size = 14 }: { type: PropertyType; size?: number }): React.JSX.Element {
  const p = { size, strokeWidth: 1.7, className: 'prop-icon' }
  switch (type) {
    case 'title':
      return <Type {...p} />
    case 'text':
      return <Text {...p} />
    case 'number':
      return <Hash {...p} />
    case 'url':
      return <Link {...p} />
    case 'select':
      return <CircleDot {...p} />
    case 'multiSelect':
      return <List {...p} />
    case 'status':
      return <Loader {...p} />
    case 'date':
      return <Calendar {...p} />
    case 'checkbox':
      return <CheckSquare {...p} />
    case 'relation':
      return <ArrowUpRight {...p} />
    case 'createdTime':
    case 'editedTime':
      return <Clock {...p} />
    case 'calculation':
      return <Sigma {...p} />
  }
}

export function Tag({ option }: { option: SelectOption | undefined }): React.JSX.Element | null {
  if (!option) return null
  return (
    <span className="tag" data-tag-color={option.color}>
      {option.name}
    </span>
  )
}

export function formatDate(value: PropertyValue): string {
  if (typeof value === 'number') {
    return new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  }
  if (typeof value !== 'string' || !value) return ''
  const [y, m, d] = value.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatNumber(prop: PropertyDef, value: PropertyValue): string {
  if (typeof value !== 'number') return ''
  return prop.numberFormat === 'percent' ? `${Math.round(value * 100)}%` : String(value)
}

/** Which comparisons make sense for a type. */
export function opsFor(type: PropertyType): { op: FilterOp; label: string }[] {
  const empty = [
    { op: 'isEmpty' as const, label: 'is empty' },
    { op: 'isNotEmpty' as const, label: 'is not empty' }
  ]
  switch (type) {
    case 'checkbox':
      return [{ op: 'is', label: 'is' }]
    case 'number':
    case 'calculation':
      return [
        { op: 'is', label: '=' },
        { op: 'isNot', label: '≠' },
        { op: 'gt', label: '>' },
        { op: 'lt', label: '<' },
        ...empty
      ]
    case 'date':
    case 'createdTime':
    case 'editedTime':
      return [
        { op: 'is', label: 'is' },
        { op: 'gt', label: 'is after' },
        { op: 'lt', label: 'is before' },
        ...empty
      ]
    case 'select':
    case 'status':
      return [{ op: 'is', label: 'is' }, { op: 'isNot', label: 'is not' }, ...empty]
    case 'multiSelect':
    case 'relation':
      return [{ op: 'contains', label: 'contains' }, { op: 'notContains', label: 'does not contain' }, ...empty]
    default:
      return [
        { op: 'contains', label: 'contains' },
        { op: 'notContains', label: 'does not contain' },
        { op: 'is', label: 'is' },
        { op: 'isNot', label: 'is not' },
        ...empty
      ]
  }
}
