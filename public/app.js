import { collectionStatusForChina } from './collection-status.mjs'
import { SUPPORTED_CURRENCIES, convertExchangeRate } from './exchange-rates.js'
import { FUEL_TREND_RANGES, fuelTrendPoints } from './fuel-trend.js'
import { selectTrendDates } from './trend-range.js'
import { resolveUpcomingFuelView } from './fuel-upcoming.js'
import { resolveFuelReminder } from './fuel-reminder.js'
import { renderChenpiReference } from './chenpi-reference.mjs'

const CHENPI_ENABLED = false

const app = document.querySelector('#app')
const readingNote = document.querySelector('#reading-note')
const refreshButton = document.querySelector('.display-refresh')
const pageTitle = document.querySelector('#page-title')
const pageKicker = document.querySelector('#page-kicker')
const pageShell = document.querySelector('.page-shell')
const topbar = document.querySelector('.topbar')
const collectionStatus = document.querySelector('#collection-status')
const bottomNavigation = document.querySelector('.bottom-nav')
if (CHENPI_ENABLED) {
  const button = element('button', '', '陈皮')
  button.type = 'button'
  button.dataset.view = 'chenpi'
  const icon = element('span', '', '❀')
  icon.setAttribute('aria-hidden', 'true')
  button.prepend(icon)
  bottomNavigation.append(button)
}
const navigationButtons = [...bottomNavigation.querySelectorAll('[data-view]')]
const formatter = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
let hasRendered = false
let activeView = 'home'
let latestData = null
let readingNoteTimer = null
let upcomingFuelTimer = null
let fuelTrendRangeId = 'recent10'
const selectedTrendDates = new Map()
const TREND_RANGES = [
  { id: 'week', label: '7个有效日' },
  { id: 'month', label: '1月', months: 1 },
  { id: 'quarter', label: '3月', months: 3 },
  { id: 'halfYear', label: '6月', months: 6 },
  { id: 'year', label: '1年', months: 12 },
]
let trendRangeId = 'week'

const TREND_COLORS = {
  'international-gold-cny-gram': '#205c50',
  au9999: '#a96f17',
  'domestic-international-gold-spread': '#9d4a3f',
  'international-silver-cny-gram': '#526f9e',
  'domestic-silver-cny-gram': '#78865b',
  'domestic-international-silver-spread': '#9d4a3f',
  'guangdong-fuel-92': '#205c50',
  'guangdong-fuel-95': '#a96f17',
  'guangdong-fuel-0-diesel': '#526f9e',
  'brand-gold-chow-sang-sang': '#205c50',
  'brand-gold-chow-tai-fook': '#a96f17',
  'brand-gold-luk-fook': '#9d4a3f',
  'brand-gold-lao-feng-xiang': '#526f9e',
}

function dateTime(value) {
  if (!value) return '暂无行情时间'
  const dateOnly = value.match(/^\d{4}-(\d{2})-(\d{2})$/)
  if (dateOnly) return `${Number(dateOnly[1])}月${Number(dateOnly[2])}日`
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const fields = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' }).formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return `${fields.month}月${fields.day}日 ${fields.hour}:${fields.minute}`
}

function dateShort(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value ?? ''
  const fields = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Shanghai' }).formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return `${fields.month}/${fields.day}`
}

function statusText(item) {
  if (item.displayStatus === 'market-closed') return '休市'
  if (item.displayStatus === 'cached') return '缓存'
  const reason = item.reason ?? ''
  if (/过期|非新鲜|新鲜度/.test(reason)) return item.assetId === 'usd-cny' ? '汇率过期' : '数据较旧'
  if (/失败|超时|请求|采集|获取/.test(reason)) return '获取失败'
  return '不可用'
}

function referenceDate(value) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return match ? `${match[1]}年${Number(match[2])}月${Number(match[3])}日` : dateTime(value)
}

function exchangeReferenceNote(exchangeRates) {
  if (!exchangeRates?.available || exchangeRates.rateType !== 'daily-reference') return null
  const match = exchangeRates.sourceObservedAt?.match(/^\d{4}-(\d{2})-(\d{2})$/)
  if (!match) return null
  return element('p', 'exchange-reference-note', `人民币折算采用 ECB ${Number(match[1])}月${Number(match[2])}日参考汇率，非盘中实时汇率。`)
}

function marketClosedPageNote(items) {
  const closed = items.filter((item) => item?.displayStatus === 'market-closed' && item.observedAt)
  if (!closed.length) return null
  const dates = [...new Set(closed.map((item) => dateTime(item.observedAt)))]
  return element('p', 'market-closed-page-note', `国内市场休市，国内报价采用最近有效交易日数据（${dates.join('、')}）`)
}

function quoteValue(item, unitLabel) {
  if (!item.available) return '暂无可靠数据'
  const sign = item.assetId.endsWith('spread') && item.value > 0 ? '+' : ''
  return `${sign}${formatter.format(item.value)}${unitLabel ? ` ${unitLabel}` : ''}`
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function statusLine(item, timeLabel = '行情时间', timeValue = item.observedAt, { showCurrentStatus = false } = {}) {
  const line = element('p', 'quote-meta')
  if (showCurrentStatus || item.displayStatus !== 'current' || !item.available) line.append(element('span', `status status-${item.displayStatus}`, statusText(item)))
  line.append(element('span', '', item.available ? `${timeLabel}：${dateTime(timeValue)}` : item.reason || '暂未取得可靠数据'))
  return line
}

function displaySourceLabel(item, fallback = '公开报价') {
  if (['au9999', 'ag-td', 'domestic-silver-cny-gram'].includes(item.assetId)) return item.assetId === 'au9999' ? '上金所 · Au99.99' : '上金所 · Ag(T+D)'
  return item.sourceLabel ?? fallback
}

function sourceLine(item, fallback = '公开报价') { return element('p', 'source-line', item.available ? displaySourceLabel(item, fallback) : '') }

function cacheNote(items) {
  if (!items.some((item) => item?.displayStatus === 'cached')) return null
  return element('p', 'cache-note', '部分数据来自最近一次有效缓存')
}

function sectionHeading(title, note) {
  const heading = element('div', 'section-heading')
  heading.append(element('h2', '', title), element('p', '', note))
  return heading
}

function chinaDate(value = new Date()) {
  const fields = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value)).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return `${fields.year}-${fields.month}-${fields.day}`
}

function rangeStartDate(range, today = chinaDate()) {
  const [year, month, day] = today.split('-').map(Number)
  if (range.days) {
    const date = new Date(Date.UTC(year, month - 1, day - range.days + 1))
    return date.toISOString().slice(0, 10)
  }
  const target = new Date(Date.UTC(year, month - 1 - range.months, 1))
  const targetYear = target.getUTCFullYear()
  const targetMonth = target.getUTCMonth() + 1
  const targetLastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate()
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(day, targetLastDay)).padStart(2, '0')}`
}

function activeTrendRange() {
  return TREND_RANGES.find((range) => range.id === trendRangeId) ?? TREND_RANGES[0]
}

function trendPoints(data, assetIds, range = activeTrendRange(), historyKey = 'history') {
  const startDate = range.id === 'week' ? null : rangeStartDate(range)
  const history = data[historyKey] ?? []
  const dates = selectTrendDates(history, assetIds, range.id, startDate)
  return assetIds.map((assetId) => ({
    assetId,
    points: history
      .filter((item) => item.assetId === assetId && dates.has(item.date ?? chinaDate(item.timestamp)))
      .map((item) => ({ ...item, timestamp: item.date ?? item.timestamp })),
  }))
}

function sharedQuoteDay(items) {
  const days = [...new Set(items.filter((item) => item?.available).map((item) => dateTime(item.observedAt).split(' ')[0]))]
  return days.length === 1 ? days[0] : null
}

function svgNode(name, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name)
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)))
  return node
}

function scaleDomain(series) {
  const points = series.flatMap((item) => item.points)
  if (!points.length) return null
  const values = points.map((item) => item.value)
  const times = points.map((item) => Date.parse(item.timestamp))
  const minValue = Math.min(...values)
  const maxValue = Math.max(...values)
  const padding = Math.max((maxValue - minValue) * 0.15, Math.abs(maxValue) * 0.002, 0.02)
  return { minValue: minValue - padding, maxValue: maxValue + padding, minTime: Math.min(...times), maxTime: Math.max(...times) }
}

function trendPointDate(point) {
  return point.date ?? chinaDate(point.timestamp)
}

function trendSelectionRows(series, date) {
  const rows = new Map()
  series.forEach(({ assetId, label, points }) => {
    const point = points.find((item) => trendPointDate(item) === date)
    if (!point) return
    const row = rows.get(point.value) ?? { value: point.value, labels: [] }
    row.labels.push(label ?? assetId)
    rows.set(point.value, row)
  })
  return [...rows.values()]
}

function chartSvg(series, { zeroLine = false, selectionPanel } = {}) {
  const domain = scaleDomain(series)
  if (!domain) return null
  const width = 320
  const height = 174
  const left = 39
  const right = 12
  const top = 17
  const bottom = 31
  const plotWidth = width - left - right
  const plotHeight = height - top - bottom
  const valueRange = domain.maxValue - domain.minValue || 1
  const hasTimeRange = domain.maxTime !== domain.minTime
  const timeRange = domain.maxTime - domain.minTime || 1
  const x = (point) => hasTimeRange ? left + (Date.parse(point.timestamp) - domain.minTime) / timeRange * plotWidth : left + plotWidth / 2
  const y = (value) => top + (domain.maxValue - value) / valueRange * plotHeight
  const svg = svgNode('svg', { class: 'trend-svg', viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': '历史趋势图，点击或触摸查看数值' })
  ;[0, .5, 1].forEach((ratio) => svg.append(svgNode('line', { x1: left, y1: top + plotHeight * ratio, x2: width - right, y2: top + plotHeight * ratio, class: 'trend-grid-line' })))
  if (zeroLine && domain.minValue <= 0 && domain.maxValue >= 0) svg.append(svgNode('line', { x1: left, y1: y(0), x2: width - right, y2: y(0), class: 'trend-zero-line' }))
  const selectedGuide = svgNode('line', { y1: top, y2: top + plotHeight, class: 'trend-selected-guide', visibility: 'hidden', 'pointer-events': 'none' })
  svg.append(selectedGuide)
  ;[domain.maxValue, (domain.maxValue + domain.minValue) / 2, domain.minValue].forEach((value) => {
    const label = svgNode('text', { x: left - 7, y: y(value) + 3, class: 'trend-axis-label', 'text-anchor': 'end' })
    label.textContent = formatter.format(value)
    svg.append(label)
  })
  const firstLabel = svgNode('text', { x: hasTimeRange ? left : width / 2, y: height - 8, class: 'trend-axis-label', ...(hasTimeRange ? {} : { 'text-anchor': 'middle' }) })
  firstLabel.textContent = dateShort(new Date(domain.minTime).toISOString())
  svg.append(firstLabel)
  if (hasTimeRange) {
    const lastLabel = svgNode('text', { x: width - right, y: height - 8, class: 'trend-axis-label', 'text-anchor': 'end' })
    lastLabel.textContent = dateShort(new Date(domain.maxTime).toISOString())
    svg.append(lastLabel)
  }
  series.forEach(({ assetId, points }) => {
    if (!points.length) return
    const commands = points.map((point, index) => {
      const pointX = x(point)
      const pointY = y(point.value)
      if (!index) return `M ${pointX} ${pointY}`
      return `L ${pointX} ${pointY}`
    })
    svg.append(svgNode('path', { d: commands.join(' '), class: 'trend-line', stroke: TREND_COLORS[assetId] }))
    points.forEach((point) => svg.append(svgNode('circle', { cx: x(point), cy: y(point.value), r: 3.5, class: 'trend-dot', fill: TREND_COLORS[assetId] })))
  })
  const pointsByDate = new Map()
  series.forEach(({ points }) => points.forEach((point) => {
    const date = trendPointDate(point)
    const entry = pointsByDate.get(date) ?? { points: [], xPositions: [] }
    entry.points.push(point)
    entry.xPositions.push(x(point))
    pointsByDate.set(date, entry)
  }))
  const datePositions = new Map([...pointsByDate].map(([date, entry]) => [date, entry.xPositions.reduce((sum, value) => sum + value, 0) / entry.xPositions.length]))
  const unit = series.some(({ assetId }) => assetId.startsWith('guangdong-fuel-')) ? '元/升' : '元/克'
  const selectionKey = series.map(({ assetId }) => assetId).join('|')
  const renderSelection = (date) => {
    const entry = pointsByDate.get(date)
    if (!entry) return
    selectedTrendDates.set(selectionKey, date)
    const selectedX = datePositions.get(date)
    selectedGuide.setAttribute('x1', selectedX)
    selectedGuide.setAttribute('x2', selectedX)
    selectedGuide.setAttribute('visibility', 'visible')
    if (!selectionPanel) return
    const dateLabel = element('p', 'trend-selection-date', dateShort(entry.points[0].timestamp))
    const values = element('div', 'trend-selection-values')
    trendSelectionRows(series, date).forEach((row) => {
      values.append(element('p', '', `${row.labels.join(' / ')}　${formatter.format(row.value)} ${unit}`))
    })
    selectionPanel.replaceChildren(dateLabel, values)
    selectionPanel.hidden = false
    selectionPanel.tabIndex = 0
  }
  const clearSelection = () => {
    selectedTrendDates.delete(selectionKey)
    selectedGuide.setAttribute('visibility', 'hidden')
    selectionPanel.hidden = true
    selectionPanel.tabIndex = -1
  }
  pointsByDate.forEach((entry, date) => {
    const selectedX = datePositions.get(date)
    const hitArea = svgNode('line', { x1: selectedX, x2: selectedX, y1: top, y2: top + plotHeight, class: 'trend-date-hit', 'pointer-events': 'stroke' })
    const title = svgNode('title')
    const rows = trendSelectionRows(series, date)
    title.textContent = `${dateShort(entry.points[0].timestamp)}\n${rows.map((row) => `${row.labels.join(' / ')}：${formatter.format(row.value)} ${unit}`).join('\n')}`
    hitArea.append(title)
    svg.append(hitArea)
  })
  svg.addEventListener('click', (event) => {
    const bounds = svg.getBoundingClientRect()
    if (!bounds.width) return
    const viewX = (event.clientX - bounds.left) / bounds.width * width
    const nearestDate = [...datePositions]
      .sort((left, right) => Math.abs(left[1] - viewX) - Math.abs(right[1] - viewX))[0]?.[0]
    if (nearestDate) renderSelection(nearestDate)
  })
  selectionPanel.setAttribute('role', 'button')
  selectionPanel.setAttribute('aria-label', '关闭选中日期')
  selectionPanel.tabIndex = -1
  selectionPanel.addEventListener('click', clearSelection)
  selectionPanel.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    clearSelection()
  })
  const previousSelection = selectedTrendDates.get(selectionKey)
  if (previousSelection && pointsByDate.has(previousSelection)) renderSelection(previousSelection)
  else {
    selectedTrendDates.delete(selectionKey)
    selectedGuide.setAttribute('visibility', 'hidden')
  }
  return svg
}

function trendLegend(items) {
  const legend = element('div', 'trend-legend')
  items.forEach(({ assetId, label }) => {
    const item = element('span', 'trend-legend-item')
    const dot = element('i', 'trend-legend-dot')
    dot.style.background = TREND_COLORS[assetId]
    item.append(dot, document.createTextNode(label))
    legend.append(item)
  })
  return legend
}

function trendRangeButtons() {
  const controls = element('div', 'trend-range')
  TREND_RANGES.forEach(({ id, label }) => {
    const button = element('button', '', label)
    button.type = 'button'
    if (id === 'week') button.title = '最近7个完整有效趋势日'
    button.setAttribute('aria-pressed', String(trendRangeId === id))
    button.addEventListener('click', () => { trendRangeId = id; render(latestData) })
    controls.append(button)
  })
  return controls
}

function accumulationNote(series, range = activeTrendRange()) {
  const points = series.flatMap((item) => item.points)
  if (!points.length) return element('p', 'trend-note', '历史数据积累中，尚无真实记录')
  const timestamps = points.map((item) => Date.parse(item.timestamp))
  const coverage = Math.max(...timestamps) - Math.min(...timestamps)
  if (points.length < 2) return element('p', 'trend-note', `历史数据积累中，目前仅有${points.length}条真实记录`)
  return element('p', 'trend-note', `${range.label}范围内，共${points.length}条真实记录`)
}

function fuelTrendRangeButtons() {
  const controls = element('div', 'trend-range fuel-trend-range')
  FUEL_TREND_RANGES.forEach((range) => {
    const button = element('button', '', range.label)
    button.type = 'button'
    button.setAttribute('aria-pressed', String(fuelTrendRangeId === range.id))
    button.addEventListener('click', () => { fuelTrendRangeId = range.id; render(latestData) })
    controls.append(button)
  })
  return controls
}

function goldTrendNote(series, range = activeTrendRange()) {
  const counts = series.map((item) => `${item.label}${item.points.length}条`)
  if (series.every((item) => item.points.length >= 2)) return accumulationNote(series, range)
  return element('p', 'trend-note', `历史数据积累中，${counts.join('，')}`)
}

function spreadTrendNote(series, currentSpread, range = activeTrendRange()) {
  const count = series[0].points.length
  if (!count) return element('p', 'trend-note', currentSpread?.available ? '暂无历史记录，等待下一次采集' : '暂无历史记录')
  if (count === 1) return element('p', 'trend-note', '当前仅有1条历史记录，数据积累中')
  return accumulationNote(series, range)
}

function trendCard({ title, note, series, zeroLine = false, showRange = false, statusNote }) {
  const card = element('section', 'trend-card')
  const heading = element('div', 'trend-card-heading')
  const titleNode = element('div')
  titleNode.append(element('h3', '', title), element('p', '', note))
  heading.append(titleNode)
  if (showRange) heading.append(trendRangeButtons())
  card.append(heading, trendLegend(series))
  const selectionPanel = element('div', 'trend-selection')
  selectionPanel.hidden = true
  const svg = chartSvg(series, { zeroLine, selectionPanel })
  if (svg) {
    card.append(svg, selectionPanel)
  }
  card.append(statusNote ? statusNote() : accumulationNote(series))
  return card
}

function fuelMovement(item) {
  if (item.points.length < 2) return '暂无前次调价记录'
  const delta = item.points.at(-1).value - item.points.at(-2).value
  if (delta === 0) return '最近一次未调价'
  return `最近一次${delta > 0 ? '上涨' : '下降'}${formatter.format(Math.abs(delta))}元/升`
}

const QUOTE_COPY = {
  'xau-usd': { title: '国际黄金', subtitle: 'XAU/USD' },
  au9999: { title: '国内黄金', subtitle: '上金所 · Au99.99' },
  'usd-cny': { title: '美元兑人民币', subtitle: 'USD/CNY' },
  'international-gold-cny-gram': { title: '国际黄金折算', subtitle: '折算人民币/克' },
  'domestic-international-gold-spread': { title: '国内外价差', subtitle: '上金所金价 - 国际折算价' },
  'xag-usd': { title: '国际白银', subtitle: 'XAG/USD' },
  'international-silver-cny-gram': { title: '国际白银折算', subtitle: '折算人民币/克' },
  'domestic-silver-cny-gram': { title: '国内白银', subtitle: '上金所 · Ag(T+D)' },
  'domestic-international-silver-spread': { title: '国内外价差', subtitle: '国内白银 - 国际折算价' },
}

function quoteCopy(item) { return QUOTE_COPY[item.assetId] ?? { title: item.label, subtitle: null } }

function quoteCard(item, className = '', { unitLabel = item.unitLabel, source = false, showSubtitle = true, timeLabel = '行情时间', timeValue = item.observedAt, showCurrentStatus = false, exceptionStatusOnly = false, showExceptionalMeta = false } = {}) {
  const card = element('article', `quote-card ${className}`)
  const copy = quoteCopy(item)
  const isSpread = item.assetId.endsWith('spread')
  const isSpot = ['xau-usd', 'xag-usd'].includes(item.assetId)
  const heading = element('div', 'quote-heading')
  const displayTitle = isSpot && !className.includes('home-quote')
    ? (item.assetId === 'xau-usd' ? '国际现货黄金' : '国际现货白银')
    : copy.title
  heading.append(element('h3', '', displayTitle))
  if (isSpread) heading.append(element('span', 'spread-heading-note', copy.subtitle))
  else if (isSpot) heading.append(element('span', 'unit', unitLabel === 'USD/盎司' ? '美元/盎司' : unitLabel))
  else if (unitLabel) heading.append(element('span', 'unit', unitLabel))
  card.append(heading)
  if (isSpread && item.available) {
    const values = element('div', 'spread-values')
    const amount = element('div', 'spread-metric')
    amount.append(element('strong', 'quote-value', quoteValue(item)), element('span', 'spread-unit', '元/克'))
    const percentage = element('div', 'spread-metric spread-percentage')
    percentage.append(element('strong', 'spread-percent-value', Number.isFinite(item.percentage) ? `${item.percentage >= 0 ? '+' : ''}${formatter.format(item.percentage)}%` : '百分比不可用'), element('span', 'spread-context', item.assetId.includes('silver') ? '相对国际白银折算价' : '相对国际折算价'))
    values.append(amount, percentage)
    card.append(values)
  } else {
    card.append(element('strong', item.available ? 'quote-value' : 'quote-value unavailable-value', quoteValue(item)))
    if (showSubtitle && !isSpot && copy.subtitle) card.append(element('p', 'quote-subtitle', copy.subtitle))
  }
  if (exceptionStatusOnly) {
    if (item.displayStatus !== 'cached' && item.displayStatus !== 'market-closed' && (item.displayStatus !== 'current' || !item.available)) card.append(element('p', 'quote-meta quote-exception', statusText(item)))
  } else if (showExceptionalMeta) {
    if (item.displayStatus !== 'cached' && item.displayStatus !== 'market-closed' && (item.displayStatus !== 'current' || !item.available)) card.append(statusLine(item, timeLabel, timeValue, { showCurrentStatus }))
  } else if (item.displayStatus !== 'cached' && item.displayStatus !== 'market-closed' && (item.displayStatus !== 'current' || !item.available)) {
    card.append(statusLine(item, timeLabel, timeValue, { showCurrentStatus }))
  }
  if (source && isSpot && item.available) {
    const spotSource = element('p', 'source-line spot-source-line')
    spotSource.append(element('span', '', copy.subtitle), element('span', '', displaySourceLabel(item)))
    card.append(spotSource)
  }
  else if (source && !isSpot && !['international-gold-cny-gram', 'au9999', 'international-silver-cny-gram', 'domestic-silver-cny-gram', 'ag-td'].includes(item.assetId) && item.sourceLabel !== '公式计算') card.append(sourceLine(item))
  return card
}

function brandRow(item, detailed) {
  const row = element('article', detailed ? 'brand-row brand-detail' : 'brand-row')
  if (detailed) {
    const main = element('div', 'brand-main')
    main.append(
      element('h3', 'brand-name', item.label),
      element('span', 'brand-product', item.product),
      element('strong', item.available ? '' : 'unavailable-value', quoteValue(item, '元/克')),
    )
    const meta = element('p', 'brand-meta', item.available ? `${dateTime(item.observedAt)} · ${displaySourceLabel(item)}` : item.reason || '暂未取得可靠数据')
    if (item.displayStatus !== 'cached' && item.displayStatus !== 'market-closed' && (item.displayStatus !== 'current' || !item.available)) meta.append(document.createTextNode(' · '), element('span', `status status-${item.displayStatus}`, statusText(item)))
    row.append(main, meta)
    return row
  }
  const label = element('div', 'brand-label')
  label.append(element('h3', '', item.label))
  if (detailed) label.append(element('p', 'product-line', item.product))
  row.append(label, element('strong', item.available ? '' : 'unavailable-value', quoteValue(item, '元/克')), statusLine(item))
  return row
}

function fuelCard(item, detailed = false) {
  const card = element('article', `fuel-card ${detailed ? 'fuel-detail' : 'fuel-summary'}`)
  card.append(element('h3', 'fuel-name', item.label))
  const valueLine = element('div', 'fuel-value-line')
  valueLine.append(element('strong', item.available ? 'quote-value' : 'quote-value unavailable-value', quoteValue(item)))
  if (item.available) valueLine.append(element('span', 'fuel-unit', '元/升'))
  card.append(valueLine)
  if (item.displayStatus !== 'cached' && item.displayStatus !== 'market-closed' && (item.displayStatus !== 'current' || !item.available)) card.append(element('p', 'quote-meta quote-exception', statusText(item)))
  return card
}

function upcomingFuelPanel(view, compact = false) {
  const reminder = resolveFuelReminder(view)
  if (reminder.state !== 'official' || reminder.outcome) {
    if (compact) return element('p', 'fuel-upcoming-summary', reminder.summary)
    const panel = element('section', 'fuel-upcoming')
    panel.append(element('h3', '', reminder.state === 'prediction' ? '媒体预测' : reminder.state === 'official' ? '官方已公告' : '下一轮调价窗口'))
    panel.append(element('p', '', reminder.summary))
    if (reminder.next) {
      panel.append(element('p', '', `${reminder.outcome && reminder.direction !== '不调整' ? '原计划窗口' : '计划窗口'}：${reminder.next.date}，24时（北京时间），不代表必然调价。`))
      const link = element('a', '', `${reminder.next.sourceName} · 核验于${reminder.next.verifiedAt}`)
      link.href = reminder.next.imageUrl
      link.target = '_blank'; link.rel = 'noopener noreferrer'
      panel.append(link)
    }
    const source = reminder.prediction ?? reminder.outcome
    if (source) {
      const link = element('a', '', source.sourceName)
      link.href = source.sourceUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'
      panel.append(element('p', '', source.title), link)
      if (source.publishedAt) panel.append(element('p', '', `发布时间：${dateTime(source.publishedAt)}（北京时间）`))
      if (source.effectiveFrom) panel.append(element('p', '', `公告执行时间：${dateTime(source.effectiveFrom)}（北京时间）`))
      if (source.collectedAt) panel.append(element('p', '', `采集时间：${dateTime(source.collectedAt)}（北京时间）`))
    } else panel.append(element('p', '', view.fuelReminder?.predictionReason ?? '暂无未过期的可靠媒体预测'))
    panel.append(element('p', 'fuel-note', '按10个工作日机制核对；节假日及临时调控可能影响安排，暂停、延迟、不调整以官方公告为准。未核实日期不外推。'))
    if (view.fuelReminder?.ruleUrl) {
      const rule = element('a', 'fuel-note', '国家发展改革委调价机制说明')
      rule.href = view.fuelReminder.ruleUrl; rule.target = '_blank'; rule.rel = 'noopener noreferrer'
      panel.append(rule)
    }
    if (view.fuelReminder?.collectedAt) panel.append(element('p', 'fuel-note', `提醒数据采集于${dateTime(view.fuelReminder.collectedAt)}（北京时间）`))
    return panel
  }
  const upcoming = view.upcomingFuel
  if (!upcoming || upcoming.status !== 'upcoming' || Date.parse(upcoming.effectiveFrom) <= Date.now()) return null
  const rows = view.fuel.map((item) => {
    const nextPrice = upcoming.prices?.[item.label]
    if (!Number.isFinite(nextPrice)) return null
    const change = item.available && item.displayStatus === 'current' ? nextPrice - item.value : null
    const changeText = change === null ? '涨跌待核对' : change > 0 ? `上涨${formatter.format(change)}` : change < 0 ? `下降${formatter.format(Math.abs(change))}` : '价格不变'
    return { item, nextPrice, changeText }
  })
  if (rows.some((row) => row === null) || rows.length !== 3) return null

  if (compact) return element('p', 'fuel-upcoming-summary', `官方已公告：${reminder.direction}，${dateTime(upcoming.effectiveFrom)}生效。${reminder.advice ?? ''}`)

  const panel = element('section', 'fuel-upcoming')
  panel.append(element('h3', '', `官方已公告：${reminder.direction}`))
  panel.append(element('p', 'fuel-upcoming-effective', `生效时间：${dateTime(upcoming.effectiveFrom)}（北京时间）`))
  const list = element('div', 'fuel-upcoming-list')
  rows.forEach(({ item, nextPrice, changeText }) => {
    const row = element('p', 'fuel-upcoming-row')
    row.append(
      element('strong', '', item.label),
      element('span', '', item.available ? `${formatter.format(item.value)} → ${formatter.format(nextPrice)}元/升` : `新价${formatter.format(nextPrice)}元/升，当前价不可用`),
      element('span', changeText.startsWith('上涨') ? 'fuel-upcoming-rise' : changeText.startsWith('下降') ? 'fuel-upcoming-fall' : '', changeText),
    )
    list.append(row)
  })
  panel.append(list)
  if (reminder.advice) panel.append(element('p', 'fuel-upcoming-advice', reminder.advice))
  const source = element('a', '', '广东省发展改革委公告')
  source.href = upcoming.sourceUrl; source.target = '_blank'; source.rel = 'noopener noreferrer'
  panel.append(source, element('p', 'fuel-note', `采集时间：${dateTime(upcoming.collectedAt)}（北京时间）`))
  return panel
}

function brandSummaryItem(item) {
  const itemNode = element('article', 'brand-summary-item')
  const heading = element('div', 'brand-summary-heading')
  heading.append(element('h3', '', item.label))
  if (item.displayStatus !== 'cached' && item.displayStatus !== 'market-closed' && (item.displayStatus !== 'current' || !item.available)) heading.append(element('span', `status status-${item.displayStatus}`, statusText(item)))
  itemNode.append(heading, element('strong', item.available ? '' : 'unavailable-value', quoteValue(item, '元/克')))
  return itemNode
}

function brandSummary(view) {
  const section = element('section', 'brands-section')
  section.append(sectionHeading('品牌黄金', '足金饰品，元/克'))
  const closedNote = marketClosedPageNote(view.brands)
  if (closedNote) section.append(closedNote)
  const note = cacheNote(view.brands)
  if (note) section.append(note)
  const summary = element('div', 'brand-summary')
  view.brands.forEach((item) => summary.append(brandSummaryItem(item)))
  section.append(summary)
  return section
}

function renderHome(view) {
  const fragment = document.createDocumentFragment()
  const goldSection = element('section', 'summary-section')
  goldSection.append(sectionHeading('黄金摘要', '国际与国内黄金'))
  const goldCacheNote = cacheNote(view.gold)
  if (goldCacheNote) goldSection.append(goldCacheNote)
  const goldGrid = element('div', 'gold-grid')
  const homeGold = view.gold
  homeGold.filter(Boolean).forEach((item) => goldGrid.append(quoteCard(item, 'home-quote', { showSubtitle: false, showExceptionalMeta: true })))
  goldSection.append(goldGrid)
  const silverSection = element('section', 'summary-section')
  silverSection.append(sectionHeading('白银摘要', '国际与国内白银'))
  const silverCacheNote = cacheNote(view.silver)
  if (silverCacheNote) silverSection.append(silverCacheNote)
  const silverGrid = element('div', 'gold-grid')
  view.silver.forEach((item) => silverGrid.append(quoteCard(item, 'home-quote', { showSubtitle: false, showExceptionalMeta: true })))
  silverSection.append(silverGrid)
  const fuelSection = element('section', 'fuel-section')
  fuelSection.append(sectionHeading('油价摘要', '广东官方最高零售价'))
  const fuelCacheNote = cacheNote(view.fuel)
  if (fuelCacheNote) fuelSection.append(fuelCacheNote)
  const fuelGrid = element('div', 'fuel-grid')
  view.fuel.forEach((item) => fuelGrid.append(fuelCard(item)))
  fuelSection.append(fuelGrid)
  const upcomingSummary = upcomingFuelPanel(view, true)
  if (upcomingSummary) fuelSection.append(upcomingSummary)
  fragment.append(goldSection, silverSection, brandSummary(view), fuelSection)
  return fragment
}

function renderGold(view) {
  const fragment = document.createDocumentFragment()
  const marketSection = element('section', 'summary-section')
  const marketQuotes = [...view.gold, ...view.references]
  const marketDate = sharedQuoteDay(marketQuotes)
  marketSection.append(sectionHeading('黄金参考', marketDate ? `数据日期：${marketDate}` : '黄金与价差'))
  const goldClosedNote = marketClosedPageNote(marketQuotes)
  if (goldClosedNote) marketSection.append(goldClosedNote)
  const goldCacheNote = cacheNote(marketQuotes)
  if (goldCacheNote) marketSection.append(goldCacheNote)
  const goldExchangeNote = exchangeReferenceNote(view.exchangeRates)
  if (goldExchangeNote) marketSection.append(goldExchangeNote)
  const goldGrid = element('div', 'gold-grid')
  view.gold.forEach((item) => goldGrid.append(quoteCard(item, item.assetId === 'domestic-international-gold-spread' ? 'gold-spread' : 'market-quote', { source: true, showExceptionalMeta: Boolean(marketDate) })))
  marketSection.append(goldGrid)
  const references = element('div', 'reference-list')
  view.references.forEach((item) => references.append(quoteCard(item, `reference-card ${['xau-usd', 'xag-usd'].includes(item.assetId) ? 'spot-quote' : ''}`, { source: true, unitLabel: item.unitLabel === 'USD/盎司' ? '美元/盎司' : item.unitLabel, showExceptionalMeta: Boolean(marketDate) })))
  marketSection.append(references)
  const historySection = element('section', 'trend-section')
  historySection.append(sectionHeading('黄金趋势', '仅展示本地真实记录'))
  historySection.append(element('p', 'trend-global-note', '趋势按完整交易数据于次日更新，数据不完整的日期将跳过'))
  const goldSeries = trendPoints(latestData, ['international-gold-cny-gram', 'au9999'])
  goldSeries[0].label = '国际黄金折算'
  goldSeries[1].label = '国内黄金'
  historySection.append(trendCard({ title: '国际与国内黄金', note: '元/克，同一坐标便于观察差距', series: goldSeries, showRange: true, statusNote: () => goldTrendNote(goldSeries) }))
  const spreadSeries = trendPoints(latestData, ['domestic-international-gold-spread'])
  spreadSeries[0].label = '国内外价差'
  const currentSpread = view.gold.find((item) => item.assetId === 'domestic-international-gold-spread')
  historySection.append(trendCard({ title: '国内外价差', note: '元/克，横线为0', series: spreadSeries, zeroLine: true, showRange: true, statusNote: () => spreadTrendNote(spreadSeries, currentSpread) }))
  const brandSection = element('section', 'brands-section')
  brandSection.append(sectionHeading('品牌黄金', '品类、时间与来源'))
  const brandClosedNote = marketClosedPageNote(view.brands)
  if (brandClosedNote) brandSection.append(brandClosedNote)
  const brandCacheNote = cacheNote(view.brands)
  if (brandCacheNote) brandSection.append(brandCacheNote)
  const brandList = element('div', 'brand-list')
  view.brands.forEach((item) => brandList.append(brandRow(item, true)))
  brandSection.append(brandList)
  const brandTrendSection = element('section', 'trend-section brand-trend-section')
  brandTrendSection.append(sectionHeading('品牌黄金趋势', '仅展示已结束自然日'))
  const brandSeries = trendPoints(latestData, [
    'brand-gold-chow-sang-sang',
    'brand-gold-chow-tai-fook',
    'brand-gold-luk-fook',
    'brand-gold-lao-feng-xiang',
  ], activeTrendRange(), 'brandHistory')
  brandSeries[0].label = '周生生'
  brandSeries[1].label = '周大福'
  brandSeries[2].label = '六福'
  brandSeries[3].label = '老凤祥'
  brandTrendSection.append(trendCard({
    title: '四品牌黄金', note: '元/克，每品牌每天最多1条真实记录', series: brandSeries, showRange: true,
    statusNote: () => goldTrendNote(brandSeries),
  }))
  fragment.append(marketSection, historySection, brandSection, brandTrendSection)
  return fragment
}

function renderSilver(view) {
  const fragment = document.createDocumentFragment()
  const marketSection = element('section', 'summary-section')
  const marketQuotes = [...view.silver, ...view.references]
  const marketDate = sharedQuoteDay(marketQuotes)
  marketSection.append(sectionHeading('白银参考', marketDate ? `数据日期：${marketDate}` : '白银与价差'))
  const silverClosedNote = marketClosedPageNote(marketQuotes)
  if (silverClosedNote) marketSection.append(silverClosedNote)
  const silverCacheNote = cacheNote(marketQuotes)
  if (silverCacheNote) marketSection.append(silverCacheNote)
  const silverExchangeNote = exchangeReferenceNote(view.exchangeRates)
  if (silverExchangeNote) marketSection.append(silverExchangeNote)
  const silverGrid = element('div', 'gold-grid')
  view.silver.forEach((item) => silverGrid.append(quoteCard(item, item.assetId.endsWith('spread') ? 'gold-spread silver-spread' : 'market-quote', { source: true, showExceptionalMeta: Boolean(marketDate) })))
  marketSection.append(silverGrid)
  const references = element('div', 'reference-list')
  view.references.forEach((item) => references.append(quoteCard(item, `reference-card ${['xau-usd', 'xag-usd'].includes(item.assetId) ? 'spot-quote' : ''}`, { source: true, unitLabel: item.unitLabel === 'USD/盎司' ? '美元/盎司' : item.unitLabel, showExceptionalMeta: Boolean(marketDate) })))
  marketSection.append(references)
  const historySection = element('section', 'trend-section')
  historySection.append(sectionHeading('白银趋势', '仅展示本地真实记录'))
  historySection.append(element('p', 'trend-global-note', '趋势按完整交易数据于次日更新，数据不完整的日期将跳过'))
  const silverSeries = trendPoints(latestData, ['international-silver-cny-gram', 'domestic-silver-cny-gram'])
  silverSeries[0].label = '国际白银折算'
  silverSeries[1].label = '国内白银'
  historySection.append(trendCard({ title: '国际与国内白银', note: '元/克，同一坐标便于观察差距', series: silverSeries, showRange: true, statusNote: () => goldTrendNote(silverSeries) }))
  const spreadSeries = trendPoints(latestData, ['domestic-international-silver-spread'])
  spreadSeries[0].label = '国内外价差'
  const currentSpread = view.silver.find((item) => item.assetId === 'domestic-international-silver-spread')
  historySection.append(trendCard({ title: '国内外价差', note: '元/克，横线为0', series: spreadSeries, zeroLine: true, showRange: true, statusNote: () => spreadTrendNote(spreadSeries, currentSpread) }))
  fragment.append(marketSection, historySection)
  return fragment
}

function renderFuel(view) {
  const fragment = document.createDocumentFragment()
  const fuelSection = element('section', 'summary-section')
  const currentFuel = view.fuel.find((item) => item.effectiveAt) ?? view.fuel[0]
  const fuelHeading = element('div', 'fuel-page-heading')
  fuelHeading.append(element('h2', '', '广东最高零售价'))
  const fuelContext = element('div', 'fuel-context')
  fuelContext.append(
    element('p', '', currentFuel?.effectiveAt ? `当前有效 · 自${dateTime(currentFuel.effectiveAt)}起执行` : '当前有效时间暂无可靠数据'),
    element('p', '', `来源：${currentFuel?.sourceLabel ?? '广东省发展改革委'}`),
    element('p', 'fuel-note', '各加油站实际售价可能低于政府最高零售价。'),
  )
  fuelHeading.append(fuelContext)
  fuelSection.append(fuelHeading)
  const fuelClosedNote = marketClosedPageNote(view.fuel)
  if (fuelClosedNote) fuelSection.append(fuelClosedNote)
  const fuelCacheNote = cacheNote(view.fuel)
  if (fuelCacheNote) fuelSection.append(fuelCacheNote)
  const fuelGrid = element('div', 'fuel-grid')
  view.fuel.forEach((item) => fuelGrid.append(fuelCard(item, true)))
  fuelSection.append(fuelGrid)
  const upcomingPanel = upcomingFuelPanel(view)
  if (upcomingPanel) fuelSection.append(upcomingPanel)
  const trendSection = element('section', 'trend-section')
  const fuelRange = FUEL_TREND_RANGES.find((range) => range.id === fuelTrendRangeId) ?? FUEL_TREND_RANGES[0]
  trendSection.append(sectionHeading('油价调整记录', '广东官方实际调价事件'), fuelTrendRangeButtons())
  const fuelSeries = fuelTrendPoints(latestData, ['guangdong-fuel-92', 'guangdong-fuel-95', 'guangdong-fuel-0-diesel'], fuelRange)
  fuelSeries[0].label = '92号汽油'
  fuelSeries[1].label = '95号汽油'
  fuelSeries[2].label = '0号柴油'
  const fuelRecordCount = new Set(fuelSeries.flatMap((item) => item.points.map((point) => point.timestamp))).size
  if (fuelRecordCount < 2) {
    trendSection.append(element('p', 'trend-note', fuelRecordCount === 1 ? '当前仅有1次调价记录，历史数据积累中' : '历史数据积累中，尚无真实调价记录'))
  } else {
    trendSection.append(trendCard({
      title: '广东油价调价趋势', note: '元/升，每个点为一次实际调价', series: fuelSeries,
      statusNote: () => element('p', 'trend-note', `${fuelRange.label}范围内，共${fuelRecordCount}次实际调价事件`),
    }))
    const movements = element('div', 'fuel-movements')
    fuelSeries.forEach((item) => movements.append(element('p', '', `${item.label}：${fuelMovement(item)}`)))
    trendSection.append(movements)
  }
  fragment.append(fuelSection, trendSection)
  return fragment
}

function renderExchange(view) {
  const rates = view.exchangeRates
  const isDailyReference = rates?.rateType === 'daily-reference'
  const fragment = document.createDocumentFragment()
  const converterSection = element('section', 'exchange-section')
  const rateDateLabel = isDailyReference ? `参考汇率数据日期：${referenceDate(rates.sourceObservedAt)}` : `汇率数据时间：${dateTime(rates?.sourceObservedAt)}`
  converterSection.append(sectionHeading('货币换算器', rates?.available ? `${rates.displayStatus === 'cached' ? '使用最近一次有效缓存 · ' : ''}${rateDateLabel}` : ''))
  const form = element('div', 'exchange-converter')
  const amount = element('input', 'exchange-amount'); amount.type = 'number'; amount.inputMode = 'decimal'; amount.min = '0'; amount.step = 'any'; amount.placeholder = '输入金额'; amount.value = '1'; amount.setAttribute('aria-label', '金额')
  const from = element('select', 'exchange-select'); from.setAttribute('aria-label', '起始币种')
  const to = element('select', 'exchange-select'); to.setAttribute('aria-label', '目标币种')
  SUPPORTED_CURRENCIES.forEach(({ code, name }) => { from.append(new Option(`${code} ${name}`, code)); to.append(new Option(`${code} ${name}`, code)) })
  from.value = 'CNY'; to.value = 'USD'
  const swap = element('button', 'exchange-swap', '⇄'); swap.type = 'button'; swap.setAttribute('aria-label', '交换币种')
  const result = element('output', 'exchange-result'); result.setAttribute('aria-live', 'polite')
  const update = () => { const converted = convertExchangeRate(amount.value, from.value, to.value, rates); result.textContent = rates?.available && converted !== null ? `${converted.toLocaleString('zh-CN', { maximumFractionDigits: 6 })} ${to.value}` : '' }
  amount.addEventListener('input', update); from.addEventListener('change', update); to.addEventListener('change', update)
  swap.addEventListener('click', () => { const current = from.value; from.value = to.value; to.value = current; update(); from.focus() })
  const isUnavailable = !rates?.available
  ;[amount, from, swap, to].forEach((control) => { control.disabled = isUnavailable })
  form.append(amount, from, swap, to, result); converterSection.append(form)
  if (isUnavailable) converterSection.append(element('p', 'exchange-unavailable', '汇率数据暂不可用，请稍后查看'))
  const listSection = element('section', 'exchange-section'); listSection.append(sectionHeading('常用汇率', '以人民币为参照'))
  const list = element('div', 'exchange-list')
  if (rates?.available) SUPPORTED_CURRENCIES.filter(({ code }) => code !== 'CNY').forEach(({ code, name, displayUnit }) => {
    const row = element('article', 'exchange-row'); const unit = displayUnit
    const value = rates.rates?.[code] ? rates.rates.CNY / rates.rates[code] * unit : null
    row.append(element('div', 'exchange-currency', `${code} ${name}`), element('strong', value === null ? 'unavailable-value' : '', value === null ? '暂无' : `${unit} ${code} = ${value.toLocaleString('zh-CN', { maximumFractionDigits: 6 })} 元`)); list.append(row)
  })
  if (rates?.available) listSection.append(list, element('p', 'exchange-source', isDailyReference ? `来源：${rates.sourceName} · 每日参考汇率（非盘中实时）` : `来源：${rates.sourceName} · 历史汇率缓存`))
  fragment.append(converterSection, listSection); update(); return fragment
}

function render(data) {
  latestData = data
  if (upcomingFuelTimer) clearTimeout(upcomingFuelTimer)
  const upcomingFuel = data?.views?.fuel?.upcomingFuel
  const upcomingDelay = Date.parse(upcomingFuel?.effectiveFrom) - Date.now()
  upcomingFuelTimer = setTimeout(() => render(data), Number.isFinite(upcomingDelay) && upcomingDelay > 0 ? Math.min(upcomingDelay + 25, 60_000) : 60_000)
  updateCollectionStatus(data?.collection)
  topbar.classList.toggle('home-topbar', activeView === 'home')
  collectionStatus.hidden = activeView !== 'home'
  let view = resolveUpcomingFuelView(data?.views?.[activeView])
  if (view?.fuel && resolveFuelReminder(view).awaiting) {
    view = { ...view, fuel: view.fuel.map((item) => item.available ? { ...item, displayStatus: 'cached', reason: '上一调价窗口结果待核实，以下为最近已核实价格' } : item) }
  }
  app.replaceChildren(activeView === 'chenpi' ? renderChenpiReference() : !view ? element('p', 'load-error', '暂时无法读取数据') : activeView === 'home' ? renderHome(view) : activeView === 'gold' ? renderGold(view) : activeView === 'silver' ? renderSilver(view) : activeView === 'exchange' ? renderExchange(view) : renderFuel(view))
  app.setAttribute('aria-busy', 'false')
  hasRendered = true
}

function selectView(viewName, focus = false) {
  if (!navigationButtons.some((button) => button.dataset.view === viewName)) return
  activeView = viewName
  const titles = { home: ['日常行情', null], gold: ['黄金', '国际、国内与品牌黄金'], silver: ['白银', '国际与国内白银'], exchange: ['汇率', null], fuel: ['广东油价', null], chenpi: ['新会陈皮', '价格参考'] }
  pageTitle.textContent = titles[viewName][0]
  pageKicker.textContent = titles[viewName][1] ?? ''
  pageKicker.hidden = !titles[viewName][1]
  topbar.classList.toggle('home-topbar', viewName === 'home')
  collectionStatus.hidden = viewName !== 'home'
  navigationButtons.forEach((button) => {
    if (button.dataset.view === viewName) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  })
  render(latestData)
  if (focus) { pageShell.scrollTo({ top: 0, behavior: 'auto' }); pageTitle.focus({ preventScroll: true }) }
}

function updateCollectionStatus(collection) {
  const status = collectionStatusForChina(collection)
  collectionStatus.replaceChildren(
    element('span', 'collection-status-label', '今日采集状态'),
    element('strong', `collection-status-value collection-status-${status.kind}`, status.label),
  )
}

function setReadingNote(message, duration = 0) {
  if (readingNoteTimer) clearTimeout(readingNoteTimer)
  readingNote.textContent = message
  readingNote.hidden = false
  if (duration) readingNoteTimer = setTimeout(() => { readingNote.hidden = true }, duration)
}

async function loadDisplay() {
  refreshButton.disabled = true
  refreshButton.setAttribute('aria-busy', 'true')
  refreshButton.textContent = '正在读取'
  setReadingNote('正在读取本地展示数据')
  try {
    if (activeView === 'chenpi') {
      render(latestData)
      setReadingNote('当前展示固定调研快照，刷新显示不会更新报价', 2200)
      return
    }
    const response = await fetch(new URL('./api/home.json', import.meta.url), { cache: 'no-store' })
    if (!response.ok) throw new Error('读取失败')
    render(await response.json())
    setReadingNote('已重新读取本地展示数据', 2200)
  } catch {
    if (!hasRendered) { app.replaceChildren(element('p', 'load-error', '暂时无法读取数据')); app.setAttribute('aria-busy', 'false') }
    setReadingNote('未能读取本地展示数据')
  } finally {
    refreshButton.disabled = false
    refreshButton.removeAttribute('aria-busy')
    refreshButton.textContent = '刷新显示'
  }
}

navigationButtons.forEach((button) => button.addEventListener('click', () => selectView(button.dataset.view, true)))
refreshButton.addEventListener('click', loadDisplay)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js')
loadDisplay()
