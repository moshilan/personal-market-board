import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function playwrightModulePath() {
  if (process.env.PLAYWRIGHT_MODULE_PATH) return process.env.PLAYWRIGHT_MODULE_PATH
  const userProfile = process.env.USERPROFILE
  if (!userProfile) throw new Error('请设置PLAYWRIGHT_MODULE_PATH或USERPROFILE以定位Playwright')
  return resolve(userProfile, '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules', 'playwright', 'index.mjs')
}

const modulePath = playwrightModulePath()
if (!existsSync(modulePath)) throw new Error('未找到Playwright，请设置PLAYWRIGHT_MODULE_PATH')
const { chromium } = await import(pathToFileURL(modulePath).href)

const [baseUrl, outputDirectory] = process.argv.slice(2)
const chenpiEnabled = process.argv.includes('--chenpi-enabled')
if (!baseUrl || !outputDirectory) throw new Error('用法：node tests/verify-home-ui.mjs <url> <截图目录>')
await mkdir(outputDirectory, { recursive: true })

const chromePath = process.env.CHROME_EXECUTABLE_PATH
  ?? (process.env.ProgramFiles ? resolve(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') : undefined)
const browser = await chromium.launch({ headless: true, ...(chromePath && existsSync(chromePath) ? { executablePath: chromePath } : {}) })

async function assertBottomNavigation(page) {
  assert.equal(await page.evaluate(() => {
    const navigation = document.querySelector('.bottom-nav').getBoundingClientRect()
    const shell = document.querySelector('.page-shell').getBoundingClientRect()
    return Math.abs(navigation.bottom - window.innerHeight) < 1 && Math.abs(shell.bottom - navigation.top) < 1
  }), true, '底部导航应贴住视口底部，滚动区域应止于导航上方')
}

try {
  for (const width of [360, 393]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
    const consoleErrors = []
    const thirdPartyRequests = []
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('request', (request) => { if (/exchangerate\.fun|currencyexchangetool\.com/.test(request.url())) thirdPartyRequests.push(request.url()) })
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.waitForLoadState('networkidle')
    await assert.doesNotReject(() => page.getByRole('heading', { name: '黄金摘要', exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByRole('heading', { name: '白银摘要', exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByRole('heading', { name: '品牌黄金', exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByRole('heading', { name: '油价摘要', exact: true }).waitFor())
    assert.equal(await page.locator('.exchange-reference-note').count(), 0, '首页不应出现ECB折算说明')
    assert.equal(await page.locator('#page-kicker').isHidden(), true)
    assert.equal(await page.locator('.topbar').evaluate((topbar) => topbar.classList.contains('home-topbar')), true)
    assert.match(await page.locator('#collection-status').innerText(), /^今日采集状态\s+(已更新 · \d{2}:\d{2}|待更新|数据异常)$/)
    assert.equal(await page.locator('#collection-status').evaluate((status) => {
      const refresh = document.querySelector('.display-refresh').getBoundingClientRect()
      const rectangle = status.getBoundingClientRect()
      return rectangle.left < refresh.left
        && rectangle.right <= refresh.left
        && Math.abs((rectangle.top + rectangle.height / 2) - (refresh.top + refresh.height / 2)) < 1
    }), true, '首页采集状态应在刷新显示按钮左侧且同一行')
    await assertBottomNavigation(page)
    assert.equal(await page.getByRole('heading', { name: '国际黄金', exact: true }).count(), 1)
    assert.equal(await page.getByRole('heading', { name: '国内黄金', exact: true }).count(), 1)
    assert.equal(await page.getByText('折算人民币/克', { exact: true }).count(), 0)
    assert.equal(await page.getByText('上金所 · Au99.99', { exact: true }).count(), 0)
    assert.equal(await page.getByText('上海黄金交易所', { exact: true }).count(), 0)
    assert.equal(await page.getByText('国际黄金人民币折算', { exact: true }).count(), 0)
    assert.equal(await page.getByText('国内外价差', { exact: true }).count(), 0)
    assert.equal(await page.getByText('USD/CNY', { exact: true }).count(), 0)
    assert.equal(await page.getByRole('heading', { name: '国际白银', exact: true }).count(), 1)
    assert.equal(await page.getByText('国际白银折算', { exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: '首页' }).getAttribute('aria-current'), 'page')
    assert.equal(await page.getByText('98号汽油').count(), 0)
    assert.equal(await page.getByText('0号柴油', { exact: true }).count(), 1)
    assert.equal(await page.locator('.brand-summary-item').count(), 4)
    assert.equal(await page.locator('.brand-summary-meta').count(), 0)
    assert.equal(await page.locator('.brand-row, .brand-detail-link').count(), 0)
    assert.equal(await page.getByText('当前有效', { exact: true }).count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    assert.equal(await page.locator('.fuel-summary').evaluateAll((items) => {
      const rectangles = items.map((item) => item.getBoundingClientRect())
      return rectangles.length === 3 && rectangles.every((rectangle) => rectangle.top === rectangles[0].top && rectangle.height === rectangles[0].height)
    }), true, '首页油价摘要卡应同一行且等高')
    assert.equal(await page.evaluate(() => {
      const scroller = document.querySelector('.page-shell')
      scroller.scrollTop = scroller.scrollHeight
      const navigationTop = document.querySelector('.bottom-nav').getBoundingClientRect().top
      const brandBottom = document.querySelector('.brand-summary').getBoundingClientRect().bottom
      const fuelBottom = document.querySelector('.fuel-grid').getBoundingClientRect().bottom
      return brandBottom <= navigationTop && fuelBottom <= navigationTop
    }), true, '滚动到页面底部时，品牌摘要和油价摘要不应被底部导航遮挡')
    const snapshot = await page.evaluate(() => fetch('/api/home.json', { cache: 'no-store' }).then((response) => response.json()))
    const ecbReferenceRates = {
      available: true, base: 'USD', rates: { CNY: 6.712589073634204, USD: 1, HKD: 7.842702560042227, JPY: 158.8545790446028, EUR: 0.8797395970792645, GBP: 0.7564528899445764, KRW: 1368.6020937802411, SGD: 1.279933139790622 },
      sourceObservedAt: '2026-09-24', collectedAt: '2026-09-25T07:37:44.761Z', sourceTimePrecision: 'date', sourceName: '欧洲央行', rateType: 'daily-reference',
    }
    snapshot.views.gold.exchangeRates = ecbReferenceRates
    snapshot.views.silver.exchangeRates = ecbReferenceRates
    const setStatus = (items, assetId, displayStatus) => {
      const item = items.find((candidate) => candidate.assetId === assetId)
      if (item) item.displayStatus = displayStatus
    }
    setStatus(snapshot.views.home.gold, 'xau-usd', 'current')
    setStatus(snapshot.views.home.gold, 'au9999', 'market-closed')
    setStatus(snapshot.views.home.silver, 'xag-usd', 'current')
    setStatus(snapshot.views.home.silver, 'domestic-silver-cny-gram', 'market-closed')
    snapshot.views.home.brands.forEach((item) => { item.displayStatus = 'current' })
    snapshot.views.home.fuel.forEach((item) => { item.displayStatus = 'current' })
    setStatus(snapshot.views.gold.gold, 'international-gold-cny-gram', 'current')
    setStatus(snapshot.views.gold.gold, 'au9999', 'market-closed')
    setStatus(snapshot.views.gold.gold, 'domestic-international-gold-spread', 'cached')
    snapshot.views.gold.references.forEach((item) => { item.displayStatus = 'current' })
    snapshot.views.gold.brands.forEach((item) => { item.displayStatus = 'current' })
    setStatus(snapshot.views.silver.silver, 'international-silver-cny-gram', 'current')
    setStatus(snapshot.views.silver.silver, 'domestic-silver-cny-gram', 'market-closed')
    setStatus(snapshot.views.silver.silver, 'domestic-international-silver-spread', 'market-closed')
    snapshot.views.silver.references.forEach((item) => { item.displayStatus = 'current' })
    snapshot.views.fuel.fuel.forEach((item) => { item.displayStatus = 'current' })
    if (!snapshot.views.home.upcomingFuel) assert.equal(await page.locator('.fuel-upcoming, .fuel-upcoming-summary').count(), 1)
    // This suite uses a saved price snapshot. The reminder suite covers elapsed windows separately.
    for (const view of [snapshot.views.home, snapshot.views.fuel]) {
      if (view.fuelReminder) view.fuelReminder.windows = []
    }
    const anomalousSnapshot = structuredClone(snapshot)
    anomalousSnapshot.views.home.xauUsd.displayStatus = 'cached'
    anomalousSnapshot.views.home.gold[0].displayStatus = 'cached'
    anomalousSnapshot.views.home.gold[1].available = false
    anomalousSnapshot.views.home.gold[1].displayStatus = 'unavailable'
    anomalousSnapshot.views.home.gold[1].reason = '测试获取失败'
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(anomalousSnapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.waitForFunction(() => !document.querySelector('.display-refresh').disabled)
    await assert.doesNotReject(() => page.getByText('部分数据来自最近一次有效缓存', { exact: true }).first().waitFor())
    assert.equal(await page.locator('.cache-note').count(), 1)
    assert.equal(await page.locator('.quote-card .status-cached, .brand-summary-item .status-cached, .fuel-card .status-cached').count(), 0)
    assert.equal(await page.locator('.market-closed-page-note').count(), 0)
    assert.equal(await page.locator('#app').innerText().then((text) => /休市|最近交易日/.test(text)), false)
    assert.equal(await page.locator('.quote-card .market-closed-note, .quote-card .status-market-closed').count(), 0)
    assert.equal(await page.locator('.quote-card, .brand-summary-item, .fuel-card').evaluateAll((cards) => cards.every((card) => !/休市|最近交易日/.test(card.innerText))), true)
    await assert.doesNotReject(() => page.getByText('获取失败', { exact: true }).waitFor())
    assert.equal(await page.getByText('当前有效', { exact: true }).count(), 0)
    assert.equal(await page.locator('.fuel-section .quote-meta').count(), 0)
    await page.unroute('**/api/home.json')
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(snapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.waitForFunction(() => !document.querySelector('.display-refresh').disabled)
    await page.unroute('**/api/home.json')
    assert.deepEqual(consoleErrors, [])
    await page.getByRole('button', { name: '黄金' }).click()
    assert.equal(await page.locator('#collection-status').isHidden(), true, '金价页不应显示今日采集状态')
    assert.equal(await page.getByText('国际、国内与品牌黄金', { exact: true }).isVisible(), true)
    await assertBottomNavigation(page)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '黄金参考', exact: true }).waitFor())
    assert.equal(await page.locator('.market-closed-page-note').count(), 1)
    assert.equal(await page.locator('.cache-note').count(), 1)
    assert.equal(await page.locator('.market-closed-note, .status-market-closed').count(), 0)
    assert.equal(await page.locator('.quote-card').evaluateAll((cards) => cards.every((card) => !/休市|最近交易日/.test(card.innerText))), true)
    assert.equal(await page.getByText('上金所 · Au99.99', { exact: true }).count(), 1)
    assert.equal(await page.getByText('上海黄金交易所', { exact: true }).count(), 0)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '国际黄金折算', exact: true }).waitFor())
    assert.equal(await page.getByRole('heading', { name: '美元兑人民币', exact: true }).count(), 0)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '国际黄金折算', exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByText('XAU/USD', { exact: true }).waitFor())
    assert.equal(await page.getByText('USD/CNY', { exact: true }).count(), 0)
    await assert.doesNotReject(() => page.getByText('美元/盎司', { exact: true }).waitFor())
    assert.equal(await page.getByText('CNY/美元', { exact: true }).count(), 0)
    assert.equal(await page.getByText('人民币折算采用 ECB 9月24日参考汇率，非盘中实时汇率。', { exact: true }).count(), 1)
    assert.equal(await page.locator('.exchange-reference-note').count(), 1, '黄金详情页只显示一次汇率说明')
    await assert.doesNotReject(() => page.getByText('折算人民币/克', { exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByText('上金所金价 - 国际折算价', { exact: true }).waitFor())
    assert.equal(await page.locator('.quote-heading h3').evaluateAll((headings) => headings.every((heading) => heading.scrollHeight <= heading.clientHeight)), true, '行情主标题不应在窄卡片内换行')
    await assert.doesNotReject(() => page.getByRole('heading', { name: '国内外价差', exact: true }).first().waitFor())
    assert.equal(await page.locator('.gold-spread .spread-values').count(), 1)
    assert.equal(await page.locator('.gold-spread .spread-percent-value').count(), 1)
    assert.equal(await page.locator('.gold-spread .spread-unit').count(), 1)
    assert.equal(await page.locator('.gold-spread .spread-context').count(), 1)
    assert.equal(await page.locator('.gold-spread .spread-heading-note').count(), 1)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '黄金趋势', exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByRole('heading', { name: '国际与国内黄金', exact: true }).waitFor())
    assert.equal(await page.locator('.trend-note').count() > 0, true)
    assert.equal(await page.locator('.trend-card .trend-range').count(), 3)
    for (const label of ['7个有效日', '1月', '3月', '6月', '1年']) {
      assert.equal(await page.locator('.trend-card').nth(0).getByRole('button', { name: label, exact: true }).count(), 1)
      assert.equal(await page.locator('.trend-card').nth(1).getByRole('button', { name: label, exact: true }).count(), 1)
      assert.equal(await page.locator('.brand-trend-section').getByRole('button', { name: label, exact: true }).count(), 1)
    }
    const goldTrendRange = page.locator('.trend-card').nth(0).getByRole('button', { name: '1月', exact: true })
    await goldTrendRange.click()
    await assert.doesNotReject(() => page.locator('.trend-card').nth(0).locator('button[aria-pressed="true"]').filter({ hasText: '1月' }).waitFor())
    const singlePointTrendSnapshot = structuredClone(snapshot)
    const trendTimestamp = snapshot.collectedAt
    const trendDate = trendTimestamp.slice(0, 10)
    const currentGold = Object.fromEntries(snapshot.views.gold.gold.map((item) => [item.assetId, item]))
    singlePointTrendSnapshot.history = [
      { assetId: 'international-gold-cny-gram', value: currentGold['international-gold-cny-gram'].value, percentage: null, date: trendDate, timestamp: trendTimestamp, observedAt: trendTimestamp, collectedAt: trendTimestamp },
      { assetId: 'au9999', value: currentGold.au9999.value, percentage: null, date: trendDate, timestamp: trendTimestamp, observedAt: trendTimestamp, collectedAt: trendTimestamp },
      { assetId: 'domestic-international-gold-spread', value: currentGold['domestic-international-gold-spread'].value, percentage: currentGold['domestic-international-gold-spread'].percentage, date: trendDate, timestamp: trendTimestamp, observedAt: trendTimestamp, collectedAt: trendTimestamp },
    ]
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(singlePointTrendSnapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await assert.doesNotReject(() => page.getByText('当前仅有1条历史记录，数据积累中', { exact: true }).waitFor())
    const singlePointGoldDots = await page.locator('.trend-card').nth(0).locator('.trend-dot').evaluateAll((dots) => dots.map((dot) => dot.getAttribute('fill')))
    assert.equal(singlePointGoldDots.filter((color) => color === '#205c50').length >= 1, true)
    assert.equal(singlePointGoldDots.filter((color) => color === '#a96f17').length >= 1, true)
    assert.equal(await page.locator('.trend-card').nth(1).locator('.trend-dot').count() >= 1, true)
    await assert.doesNotReject(() => page.getByText('历史数据积累中，国际黄金折算1条，国内黄金1条', { exact: true }).waitFor())
    assert.equal(await page.locator('.trend-card').nth(0).locator('.trend-axis-label').evaluateAll((labels) => labels.filter((label) => /^\d+\/\d+$/.test(label.textContent)).length), 1)
    await page.unroute('**/api/home.json')
    const trendRanges = [-10, -2].map((daysAgo) => new Date(Date.now() + daysAgo * 24 * 60 * 60 * 1000).toISOString())
    const rangeSnapshot = structuredClone(snapshot)
    rangeSnapshot.history = [
      ...trendRanges.flatMap((timestamp, index) => [
        { assetId: 'international-gold-cny-gram', value: 950 + index * 10, date: timestamp.slice(0, 10), timestamp, observedAt: timestamp, collectedAt: timestamp },
        { assetId: 'au9999', value: 980 + index * 10, date: timestamp.slice(0, 10), timestamp, observedAt: timestamp, collectedAt: timestamp },
        { assetId: 'domestic-international-gold-spread', value: 30, date: timestamp.slice(0, 10), timestamp, observedAt: timestamp, collectedAt: timestamp },
      ]),
    ]
    rangeSnapshot.brandHistory = ['brand-gold-chow-sang-sang', 'brand-gold-chow-tai-fook', 'brand-gold-luk-fook', 'brand-gold-lao-feng-xiang'].flatMap((assetId) => trendRanges.map((timestamp) => ({
      assetId, value: 1392, date: timestamp.slice(0, 10), timestamp, observedAt: timestamp, collectedAt: timestamp,
    })))
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(rangeSnapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.locator('.trend-card').nth(0).getByRole('button', { name: '7个有效日', exact: true }).click()
    assert.equal(await page.locator('.trend-card').nth(0).locator('.trend-dot').count(), 4)
    await page.locator('.trend-card').nth(0).getByRole('button', { name: '1月', exact: true }).click()
    assert.equal(await page.locator('.trend-card').nth(0).locator('.trend-dot').count(), 4)
    const pairedTrend = page.locator('.trend-card').nth(0).locator('.trend-svg')
    assert.equal(await pairedTrend.evaluate((svg) => getComputedStyle(svg).touchAction), 'pan-y', '图表触摸需保留页面纵向滚动')
    await pairedTrend.tap({ position: { x: 0.2 * 320, y: 85 } })
    const pairedSelection = page.locator('.trend-card').nth(0).locator('.trend-selection')
    await pairedSelection.waitFor({ state: 'visible' })
    assert.match(await pairedSelection.locator('.trend-selection-date').innerText(), /^\d+\/\d+$/)
    assert.deepEqual(await pairedSelection.locator('.trend-selection-values p').allTextContents(), ['国际黄金折算　950.00 元/克', '国内黄金　980.00 元/克'])
    await pairedTrend.tap({ position: { x: 0.9 * 320, y: 85 } })
    assert.deepEqual(await pairedSelection.locator('.trend-selection-values p').allTextContents(), ['国际黄金折算　960.00 元/克', '国内黄金　990.00 元/克'])
    assert.equal(await pairedTrend.locator('.trend-selected-guide[visibility="visible"]').count(), 1, '选中日期显示弱化竖线')
    assert.deepEqual(await pairedTrend.evaluate((svg) => ({ outlineStyle: getComputedStyle(svg).outlineStyle, cardBorder: getComputedStyle(svg.closest('.trend-card')).borderWidth })), { outlineStyle: 'none', cardBorder: '1px' }, '点选状态仅用竖线和数值卡表达，图表卡保持细边框')
    await page.locator('.trend-card').nth(0).screenshot({ path: resolve(outputDirectory, `gold-trend-selected-${width}.png`) })
    await pairedSelection.tap()
    await pairedSelection.waitFor({ state: 'hidden' })
    assert.equal(await pairedTrend.locator('.trend-selected-guide[visibility="visible"]').count(), 0, '点击数值卡片后竖线应隐藏')
    await pairedTrend.tap({ position: { x: 0.9 * 320, y: 85 } })
    await pairedSelection.waitFor({ state: 'visible' })
    await pairedSelection.focus()
    await pairedSelection.press('Space')
    await pairedSelection.waitFor({ state: 'hidden' })
    await pairedTrend.tap({ position: { x: 0.9 * 320, y: 85 } })
    await pairedSelection.waitFor({ state: 'visible' })
    const brandTrend = page.locator('.brand-trend-section .trend-svg')
    await brandTrend.tap({ position: { x: 0.2 * 320, y: 85 } })
    const brandSelection = page.locator('.brand-trend-section .trend-selection')
    assert.deepEqual(await brandSelection.locator('.trend-selection-values p').allTextContents(), ['周生生 / 周大福 / 六福 / 老凤祥　1,392.00 元/克'])
    await page.locator('.trend-card').nth(1).locator('.trend-svg').tap({ position: { x: 0.2 * 320, y: 85 } })
    assert.equal(await page.locator('.trend-card').nth(1).locator('.trend-selection-values p').count(), 1, '单线价差图只显示一个数值行')
    const brandTooltip = await page.locator('.brand-trend-section .trend-svg title').allTextContents()
    assert.equal(brandTooltip.some((text) => ['周生生', '周大福', '六福', '老凤祥'].every((brand) => text.includes(brand)) && text.includes('1,392.00 元/克')), true)
    assert.equal(await page.locator('.brand-trend-section .trend-dot').count(), rangeSnapshot.brandHistory.length)
    await page.unroute('**/api/home.json')
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.waitForFunction(() => !document.querySelector('.display-refresh').disabled)
    assert.equal(await page.getByText('当前有效', { exact: true }).count(), 0)
    assert.equal(await page.getByText('来源：公式计算', { exact: true }).count(), 0)
    assert.equal(await page.getByText('来源：上海黄金交易所', { exact: true }).count(), 0)
    await assert.doesNotReject(() => page.getByText(/gold-api\.com/).waitFor())
    assert.equal(await page.locator('.source-line').evaluateAll((items) => items.every((item) => !item.textContent.includes('来源：'))), true)
    assert.equal(await page.locator('.brand-detail .brand-main').count(), 4)
    assert.equal(await page.locator('.brand-detail .brand-meta').count(), 4)
    assert.equal(await page.locator('.brand-detail .source-line').count(), 0)
    assert.equal(await page.locator('.brand-detail .brand-main').evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth)), true, '品牌黄金首行不应横向溢出')
    await assert.doesNotReject(() => page.getByRole('heading', { name: '品牌黄金趋势', exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByRole('heading', { name: '四品牌黄金', exact: true }).waitFor())
    assert.equal(await page.locator('.brand-trend-section .trend-legend-item').count(), 4)
    assert.equal(await page.locator('.brand-trend-section').evaluate((section) => section.scrollWidth <= section.clientWidth), true, '品牌趋势图不应横向溢出')
    assert.equal(await page.evaluate(() => {
      const scroller = document.querySelector('.page-shell')
      scroller.scrollTop = scroller.scrollHeight
      const navigationTop = document.querySelector('.bottom-nav').getBoundingClientRect().top
      return document.querySelector('.brand-row:last-child').getBoundingClientRect().bottom <= navigationTop
    }), true, '金价页最后一个品牌不应被底部导航遮挡')
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(snapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.waitForFunction(() => !document.querySelector('.display-refresh').disabled)
    await page.unroute('**/api/home.json')
    await page.getByRole('button', { name: '白银' }).click()
    assert.equal(await page.locator('#collection-status').isHidden(), true, '白银页不应显示今日采集状态')
    assert.equal(await page.locator('#page-title').textContent(), '白银')
    assert.equal(await page.getByRole('button', { name: '白银' }).getAttribute('aria-current'), 'page')
    await assertBottomNavigation(page)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '白银参考', exact: true }).waitFor())
    assert.equal(await page.locator('.market-closed-page-note').count(), 1)
    assert.equal(await page.locator('.market-closed-note, .status-market-closed').count(), 0)
    assert.equal(await page.locator('.quote-card').evaluateAll((cards) => cards.every((card) => !/休市|最近交易日/.test(card.innerText))), true)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '国际白银折算', exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByRole('heading', { name: '国内白银', exact: true }).waitFor())
    assert.equal(await page.getByText('上金所 · Ag(T+D)', { exact: true }).count(), 1)
    assert.equal(await page.getByText('上海黄金交易所', { exact: true }).count(), 0)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '国内外价差', exact: true }).first().waitFor())
    assert.equal(await page.getByText('人民币折算采用 ECB 9月24日参考汇率，非盘中实时汇率。', { exact: true }).count(), 1)
    assert.equal(await page.locator('.exchange-reference-note').count(), 1, '白银详情页只显示一次汇率说明')
    await assert.doesNotReject(() => page.getByText('XAG/USD', { exact: true }).waitFor())
    assert.equal(await page.getByText('USD/CNY', { exact: true }).count(), 0)
    await assert.doesNotReject(() => page.getByText('美元/盎司', { exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByRole('heading', { name: '白银趋势', exact: true }).waitFor())
    await page.locator('.trend-card').first().getByRole('button', { name: '7个有效日', exact: true }).click()
    await page.locator('.trend-card').nth(0).locator('.trend-svg').tap({ position: { x: 0.5 * 320, y: 85 } })
    assert.equal(await page.locator('.trend-card').nth(0).locator('.trend-selection-values p').count() > 0, true, '白银趋势图应支持触摸查看数值')
    assert.equal(await page.locator('.trend-card .trend-range').count(), 2)
    for (const label of ['7个有效日', '1月', '3月', '6月', '1年']) {
      assert.equal(await page.locator('.trend-card').nth(0).getByRole('button', { name: label, exact: true }).count(), 1)
      assert.equal(await page.locator('.trend-card').nth(1).getByRole('button', { name: label, exact: true }).count(), 1)
    }
    assert.equal(await page.getByText('当前有效', { exact: true }).count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    const ecbExchangeSnapshot = structuredClone(snapshot)
    ecbExchangeSnapshot.views.exchange.exchangeRates = ecbReferenceRates
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(ecbExchangeSnapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.getByRole('button', { name: '汇率' }).click()
    assert.equal(await page.getByRole('heading', { name: '汇率', exact: true }).count(), 1)
    assert.equal(await page.locator('.bottom-nav button').count(), chenpiEnabled ? 6 : 5)
    assert.equal(await page.locator('.exchange-select').count(), 2)
    assert.equal(await page.getByRole('button', { name: '交换币种' }).count(), 1)
    assert.equal(await page.getByRole('button', { name: '交换币种' }).innerText(), '⇄')
    assert.equal(await page.getByText('参考汇率数据日期：2026年9月24日', { exact: true }).count(), 1)
    assert.equal(await page.locator('.exchange-source').innerText(), '来源：欧洲央行 · 每日参考汇率（非盘中实时）')
    assert.equal(await page.locator('.exchange-row').count(), 7)
    assert.equal(await page.locator('.exchange-select').evaluateAll((items) => {
      const widths = items.map((item) => Math.round(item.getBoundingClientRect().width))
      const swap = document.querySelector('.exchange-swap').getBoundingClientRect()
      return widths[0] === widths[1] && Math.round(swap.width) === 48 && swap.left > items[0].getBoundingClientRect().right && swap.right < items[1].getBoundingClientRect().left
    }), true)
    await page.locator('.exchange-amount').fill('100')
    await page.locator('.exchange-select').nth(0).selectOption('JPY')
    await page.locator('.exchange-select').nth(1).selectOption('USD')
    assert.match(await page.locator('.exchange-result').innerText(), /USD$/)
    await page.getByRole('button', { name: '交换币种' }).click()
    assert.equal(await page.locator('.exchange-select').nth(0).inputValue(), 'USD')
    assert.equal(await page.locator('.exchange-select').nth(1).inputValue(), 'JPY')
    for (const code of ['CNY', 'SGD', 'KRW', 'HKD', 'GBP']) await page.locator('.exchange-select').nth(0).selectOption(code)
    await page.locator('.exchange-amount').fill('-1')
    assert.equal(await page.locator('.exchange-result').innerText(), '')
    assert.deepEqual(thirdPartyRequests, [])
    await page.unroute('**/api/home.json')
    const unavailableExchangeSnapshot = structuredClone(snapshot)
    unavailableExchangeSnapshot.views.exchange.exchangeRates = { available: false, rates: {}, reason: '后台数据不可用' }
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(unavailableExchangeSnapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await assert.doesNotReject(() => page.getByText('汇率数据暂不可用，请稍后查看', { exact: true }).waitFor())
    assert.equal(await page.getByText('汇率数据暂不可用，请稍后查看', { exact: true }).count(), 1)
    assert.equal(await page.getByText('当前汇率不可用', { exact: true }).count(), 0)
    assert.equal(await page.getByText('暂无可靠汇率', { exact: true }).count(), 0)
    await page.unroute('**/api/home.json')
    const cachedExchangeSnapshot = structuredClone(snapshot)
    cachedExchangeSnapshot.views.exchange.exchangeRates = {
      available: true, base: 'USD', rates: { CNY: 6.71, USD: 1, HKD: 7.84, JPY: 158, EUR: 0.88, GBP: 0.76, KRW: 1360, SGD: 1.28 },
      sourceObservedAt: '2026-09-24', collectedAt: '2026-09-25T03:30:00.000Z', sourceTimePrecision: 'date', sourceName: '欧洲央行', rateType: 'daily-reference',
      displayStatus: 'cached', liveStatus: 'unavailable', liveReason: '上游请求失败',
    }
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(cachedExchangeSnapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.getByRole('button', { name: '汇率' }).click()
    assert.equal(await page.getByText('使用最近一次有效缓存 · 参考汇率数据日期：2026年9月24日', { exact: true }).count(), 1)
    assert.equal(await page.locator('.exchange-source').innerText(), '来源：欧洲央行 · 每日参考汇率（非盘中实时）')
    assert.equal(await page.locator('.exchange-row').count(), 7)
    assert.equal(await page.getByText('汇率数据暂不可用，请稍后查看', { exact: true }).count(), 0)
    await page.unroute('**/api/home.json')
    const upcomingSnapshot = structuredClone(snapshot)
    const fuelTestTimestamp = new Date().toISOString()
    const upcomingFixture = {
      status: 'upcoming',
      effectiveFrom: new Date(Date.now() + 86_400_000).toISOString(),
      sourceUrl: 'https://drc.gd.gov.cn/spjg/content/post_999.html',
      prices: { '92号汽油': 8.7, '95号汽油': 9.4, '0号柴油': 8.4 },
    }
    for (const view of [upcomingSnapshot.views.home, upcomingSnapshot.views.fuel]) {
      view.upcomingFuel = upcomingFixture
      view.fuel = view.fuel.map((item) => ({
        ...item,
        available: true,
        displayStatus: 'current',
        value: { '92号汽油': 8.63, '95号汽油': 9.35, '0号柴油': 8.31 }[item.label],
      }))
    }
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(upcomingSnapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.getByRole('button', { name: '首页' }).click()
    assert.equal(await page.locator('.fuel-upcoming-summary').count(), 1)
    assert.match(await page.locator('.fuel-upcoming-summary').innerText(), /^官方已公告：上涨，.+生效。.+已确定上涨/)
    assert.equal((await page.locator('.fuel-upcoming-summary').innerText()).includes('8.70'), false)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await page.getByRole('button', { name: '油价' }).click()
    assert.equal(await page.locator('#collection-status').isHidden(), true, '油价页不应显示今日采集状态')
    assert.equal(await page.getByRole('button', { name: '油价' }).getAttribute('aria-current'), 'page')
    assert.equal(await page.locator('#page-kicker').isHidden(), true)
    await assertBottomNavigation(page)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '广东最高零售价', exact: true, level: 2 }).waitFor())
    await assert.doesNotReject(() => page.getByText(/^当前有效 · 自.+起执行$/).waitFor())
    await assert.doesNotReject(() => page.getByText('来源：广东省发展改革委', { exact: true }).waitFor())
    await assert.doesNotReject(() => page.getByText('各加油站实际售价可能低于政府最高零售价。', { exact: true }).waitFor())
    assert.equal(await page.getByRole('heading', { name: '0号柴油', exact: true }).count(), 1)
    assert.equal(await page.locator('.fuel-grid').evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length), 3)
    assert.equal(await page.locator('.fuel-detail .fuel-unit').count(), 3)
    assert.equal(await page.locator('.fuel-detail .fuel-name').evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth)), true, '油品名称不应在三列卡片内换行或溢出')
    assert.equal(await page.locator('.fuel-detail').evaluateAll((items) => {
      const rectangles = items.map((item) => item.getBoundingClientRect())
      return rectangles.length === 3 && rectangles.every((rectangle) => rectangle.top === rectangles[0].top && rectangle.height === rectangles[0].height)
    }), true, '三张油价卡应同一行且等高')
    assert.equal(await page.locator('.fuel-detail .source-line').count(), 0)
    assert.equal(await page.locator('.fuel-detail .quote-meta').count(), 0)
    assert.equal(await page.locator('.fuel-upcoming').count(), 1, await page.locator('#app').innerText())
    const upcomingRows = await page.locator('.fuel-upcoming-row').allTextContents()
    assert.equal(upcomingRows.length, 3)
    assert.equal(upcomingRows[0].includes('8.63 → 8.70元/升'), true)
    assert.equal(upcomingRows[0].includes('上涨0.07'), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await assert.doesNotReject(() => page.getByRole('heading', { name: '油价调整记录', exact: true }).waitFor())
    const fuelTrendCard = page.locator('.trend-card').filter({ has: page.getByRole('heading', { name: '广东油价调价趋势', exact: true }) })
    const fuelTrendControls = page.locator('.fuel-trend-range')
    await assert.doesNotReject(() => fuelTrendCard.waitFor())
    assert.deepEqual(await fuelTrendControls.locator('button').allTextContents(), ['近10次', '半年', '1年'])
    assert.equal(await page.getByText('仅展示可靠行情记录', { exact: true }).count(), 0)
    const fuelAssetIds = ['guangdong-fuel-92', 'guangdong-fuel-95', 'guangdong-fuel-0-diesel']
    const fuelEvents = new Map()
    snapshot.history.filter((item) => fuelAssetIds.includes(item.assetId)).forEach((item) => {
      const event = fuelEvents.get(item.date) ?? new Set()
      event.add(item.assetId)
      fuelEvents.set(item.date, event)
    })
    const completeFuelDates = [...fuelEvents].filter(([, assets]) => fuelAssetIds.every((assetId) => assets.has(assetId))).map(([date]) => date).sort()
    assert.equal(completeFuelDates.length >= 2, true, '油价趋势回归需要至少两次三种油品日期对齐的真实调价记录')
    const fuelDates = completeFuelDates.slice(-2)
    assert.equal(await fuelTrendCard.locator('.trend-dot').count(), Math.min(10, completeFuelDates.length) * 3)
    const recent10Button = fuelTrendControls.getByRole('button', { name: '近10次', exact: true })
    const halfYearButton = fuelTrendControls.getByRole('button', { name: '半年', exact: true })
    const yearButton = fuelTrendControls.getByRole('button', { name: '1年', exact: true })
    assert.equal(await recent10Button.getAttribute('aria-pressed'), 'true')
    await halfYearButton.click()
    assert.equal(await halfYearButton.getAttribute('aria-pressed'), 'true')
    assert.equal(await recent10Button.getAttribute('aria-pressed'), 'false')
    assert.equal(await fuelTrendCard.locator('.trend-dot').count() > 0, true)
    await yearButton.click()
    assert.equal(await yearButton.getAttribute('aria-pressed'), 'true')
    assert.equal(await halfYearButton.getAttribute('aria-pressed'), 'false')
    assert.equal(await fuelTrendCard.locator('.trend-dot').count() > 0, true)
    await recent10Button.click()
    const fuelTrendSnapshot = structuredClone(snapshot)
    fuelTrendSnapshot.history = snapshot.history.filter((item) => fuelAssetIds.includes(item.assetId) && fuelDates.includes(item.date))
    assert.equal(fuelTrendSnapshot.history.length, 6, '两次完整油价事件夹具应只含6条记录')
    await page.unroute('**/api/home.json')
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(fuelTrendSnapshot) }))
    const fuelSnapshotResponse = page.waitForResponse((response) => response.url().includes('/api/home.json'))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await fuelSnapshotResponse
    await page.getByText('已重新读取本地展示数据').waitFor()
    await assert.doesNotReject(() => fuelTrendCard.waitFor())
    assert.deepEqual(await fuelTrendControls.locator('button').allTextContents(), ['近10次', '半年', '1年'])
    assert.equal(await fuelTrendCard.locator('.trend-dot').count(), 6)
    const fuelTrendSvg = fuelTrendCard.locator('.trend-svg')
    await fuelTrendSvg.tap({ position: { x: 0.2 * 320, y: 85 } })
    const fuelSelectedRows = await fuelTrendCard.locator('.trend-selection-values p').allTextContents()
    assert.deepEqual(fuelSelectedRows.map((row) => row.split('　')[0]), ['92号汽油', '95号汽油', '0号柴油'])
    assert.equal(fuelSelectedRows.every((row) => /\d+\.\d{2} 元\/升$/.test(row)), true)
    await fuelTrendSvg.scrollIntoViewIfNeeded()
    const touchScroll = await page.evaluate(async () => {
      const scroller = document.querySelector('.page-shell')
      const svg = document.querySelector('.trend-card .trend-svg')
      const rect = svg.getBoundingClientRect()
      const startTop = scroller.scrollTop
      const x = Math.round(rect.left + rect.width / 2)
      const y = Math.round(rect.top + rect.height / 2)
      return { startTop, x, y }
    })
    const touchClient = await page.context().newCDPSession(page)
    await touchClient.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchScroll.x, y: touchScroll.y }] })
    await touchClient.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchScroll.x, y: touchScroll.y - 90 }] })
    await touchClient.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touchClient.detach()
    assert.equal(await page.locator('.page-shell').evaluate((scroller, startTop) => scroller.scrollTop > startTop, touchScroll.startTop), true, '沿图表纵向滑动仍应滚动页面')
    assert.equal(await fuelTrendCard.locator('.trend-line').evaluateAll((lines) => lines.length === 3 && lines.every((line) => /\bL\b/.test(line.getAttribute('d')) && !/\b[HV]\b/.test(line.getAttribute('d')))), true, '调价记录应由直线段直接连接')
    await page.unroute('**/api/home.json')
    await page.route('**/api/home.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(snapshot) }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    assert.equal(await page.evaluate(() => {
      const scroller = document.querySelector('.page-shell')
      scroller.scrollTop = scroller.scrollHeight
      const navigationTop = document.querySelector('.bottom-nav').getBoundingClientRect().top
      return document.querySelector('.fuel-card:last-child').getBoundingClientRect().bottom <= navigationTop
    }), true, '油价页最后一个油品不应被底部导航遮挡')
    if (chenpiEnabled) {
      await page.getByRole('button', { name: '陈皮', exact: true }).click()
      await page.getByRole('heading', { name: '公开报价观察', exact: true }).waitFor()
      await page.getByRole('heading', { name: '市场走访参考', exact: true }).waitFor()
      await page.getByRole('heading', { name: '历史与其他参考', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: '陈皮', exact: true }).getAttribute('aria-current'), 'page')
      assert.equal(await page.locator('#collection-status').isHidden(), true)
      assert.equal(await page.locator('.trend-card, .trend-svg').count(), 0)
      assert.deepEqual(await page.locator('.chenpi-section h2').allTextContents(), ['公开报价观察', '市场走访参考', '历史与其他参考'])
      assert.equal(await page.locator('.chenpi-current > .chenpi-section-note').textContent(), '2026-09-28核验：5条挂牌，4家独立商家。同商家多个商品不增加商家数；页面展示不等于价格仍有效或成交。')
      const marketReference = page.locator('.chenpi-market')
      assert.deepEqual(await marketReference.locator('.chenpi-card h3').allTextContents(), ['3–5年', '7–8年', '8–10年及以上'])
      assert.deepEqual(await marketReference.locator('.chenpi-price').allTextContents(), ['200–580元/斤', '800–1,200元/斤', '1,200–2,000及以上元/斤'])
      assert.equal(await page.getByText('价格资料快照截至2026年9月28日，本页暂不自动更新。', { exact: true }).count(), 1)
      assert.equal(await page.locator('.chenpi-empty, .chenpi-village').count(), 0)
      assert.equal(await page.locator('.chenpi-history-table tbody tr').count(), 12)
      assert.equal(await page.locator('.chenpi-history .chenpi-card, .chenpi-excluded .chenpi-card').count(), 0)
      assert.deepEqual(await page.locator('.chenpi-current .chenpi-card').evaluateAll((cards) => cards.map((card) => card.dataset.quoteId)), ['dongjia-luo-10-years', 'tianma-luo-5-years', 'chakeng-zhang-2020-erhong', 'chakeng-zhimian-2023-erhong-250g', 'tianma-cha-story-10-years-50g'])
      assert.equal(await page.locator('.chenpi-excluded .chenpi-audit-record').count(), 2)
      assert.deepEqual(await page.locator('.chenpi-listing-tier').evaluateAll((lanes) => lanes.map((lane) => lane.dataset.tier)), ['supply', 'retail', 'branded-retail'])
      assert.equal(await page.locator('.chenpi-card').evaluateAll((cards) => cards.every((card) => {
        const source = card.querySelector('.chenpi-source a')
        const priceTime = card.querySelector('.chenpi-date')?.textContent ?? ''
        return source?.href.startsWith('https://') && priceTime.includes('2026-09-28')
      })), true, '每条价格有来源及精确到日的时间锚点')
      assert.equal(await marketReference.locator('.chenpi-date').evaluateAll((dates) => dates.every((date) => date.textContent.startsWith('报道时间：2026年1月13日'))), true)
      assert.equal(await page.locator('[data-quote-id="core-10-years-circle-guidance"] .chenpi-date').textContent(), '报价日期：2026年1月 · 报道时间：2026年7月28日 · 采集时间：2026-09-28')
      assert.equal(await page.locator('[data-quote-id="tianma-cha-story-10-years-50g"] .chenpi-price').textContent(), '108元 / 50g')
      assert.match(await page.locator('[data-quote-id="tianma-cha-story-10-years-50g"] .chenpi-converted').textContent(), /折合约1,080元\/斤/)
      assert.equal(await page.locator('[data-quote-id="chakeng-zhimian-2023-erhong-250g"] .chenpi-price').textContent(), '255元 / 250g')
      assert.match(await page.locator('[data-quote-id="chakeng-zhimian-2023-erhong-250g"] h3').textContent(), /新皮／柑皮/)
      assert.equal(await page.locator('.chenpi-card').count(), 9)
      assert.equal(await page.locator('.chenpi-current .chenpi-card').evaluateAll((cards) => cards.every((card) => card.querySelector('.chenpi-page-check')?.textContent.startsWith('截至2026-09-28页面仍显示该价') && card.querySelector('.chenpi-year-evidence'))), true)
      assert.match(await page.locator('[data-quote-id="chakeng-zhimian-2023-erhong-250g"] .chenpi-page-check').textContent(), /255元\/250g/)
      assert.equal(await page.locator('.chenpi-card').evaluateAll((cards) => cards.some((card) => Array.from(card.querySelectorAll('p')).some((line) => /[：:]\s*(未披露|暂无|未知|未确认|—)\s*$/.test(line.textContent)))), false)
      assert.equal(await page.locator('.chenpi-current').getByText('该商家挂牌范围，不代表市场区间', { exact: true }).count(), 2)
      assert.equal(await page.locator('.chenpi-current .chenpi-listing-tier .chenpi-category-note').count(), 3)
      assert.equal(await page.locator('.chenpi-current').getByText(/其余组合暂无可核当前报价/).count(), 1)
      assert.equal(await page.locator('#app').evaluate((app) => /1年陈皮|年限行情/.test(app.textContent)), false)
      assert.equal(await page.locator('.chenpi-guidance, .chenpi-history, .chenpi-excluded').evaluateAll((groups) => groups.every((group) => !group.open)), true)
      await page.getByRole('button', { name: '查看1年新皮／柑皮历史参考', exact: true }).click()
      assert.equal(await page.locator('.chenpi-history').getAttribute('open'), '')
      assert.equal(await page.locator('.chenpi-history [data-year-band="1"]').count(), 3)
      assert.equal(await page.locator('.chenpi-history [data-year-band="1"]').first().evaluate((row) => row === document.activeElement), true)
      assert.equal(await page.locator('[data-quote-id="chakeng-zhimian-2023-erhong-250g"]').getAttribute('data-year-band'), null)
      await page.locator('.chenpi-history-table').scrollIntoViewIfNeeded()
      assert.match(await page.locator('.chenpi-history-table caption').textContent(), /报道时间：2025年10月12日.*采集时间：2026-09-28/)
      assert.equal(await page.locator('.chenpi-history-table').evaluate((table) => table.getBoundingClientRect().right <= window.innerWidth - 16), true)
      await page.screenshot({ path: resolve(outputDirectory, `chenpi-${width}-history.png`) })
      await page.locator('.chenpi-history summary').click()
      await page.locator('.chenpi-guidance summary').click()
      assert.equal(await page.locator('.chenpi-guidance .chenpi-card').isVisible(), true)
      await page.locator('.chenpi-guidance .chenpi-card').scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(outputDirectory, `chenpi-${width}-guidance.png`) })
      await page.locator('.chenpi-guidance summary').click()
      await page.locator('.chenpi-excluded summary').click()
      await page.locator('.chenpi-excluded .chenpi-audit-record').last().scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(outputDirectory, `chenpi-${width}-excluded.png`) })
      await page.locator('.chenpi-excluded summary').click()
      await page.evaluate(() => { document.querySelector('.page-shell').scrollTop = 0 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      await assertBottomNavigation(page)
      await page.screenshot({ path: resolve(outputDirectory, `chenpi-${width}.png`) })
      const entirePageHeight = await page.locator('.page-shell').evaluate((shell) => shell.scrollHeight + 68)
      await page.setViewportSize({ width, height: entirePageHeight })
      await page.screenshot({ path: resolve(outputDirectory, `chenpi-${width}-entire.png`), fullPage: true })
      await page.setViewportSize({ width, height: 844 })
      assert.equal(await page.evaluate(() => {
        const scroller = document.querySelector('.page-shell')
        scroller.scrollTop = scroller.scrollHeight
        return document.querySelector('.chenpi-excluded').getBoundingClientRect().bottom <= document.querySelector('.bottom-nav').getBoundingClientRect().top
      }), true, '末尾次级资料应能完整滚动到导航上方')
      await page.screenshot({ path: resolve(outputDirectory, `chenpi-${width}-bottom.png`) })
      await page.getByRole('button', { name: '刷新显示' }).click()
      await page.getByText('当前展示固定调研快照，刷新显示不会更新报价', { exact: true }).waitFor()
    }
    await page.getByRole('button', { name: '首页' }).click()
    await page.screenshot({ path: resolve(outputDirectory, `home-${width}.png`), fullPage: true })
    await page.route('**/api/home.json', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    await page.getByRole('button', { name: '刷新显示' }).click()
    await page.getByText('未能读取本地展示数据').waitFor()
    assert.equal(await page.getByRole('heading', { name: '黄金摘要', exact: true }).count(), 1)
    await page.screenshot({ path: resolve(outputDirectory, `home-${width}-read-failure.png`), fullPage: true })
    await page.close()
    if (chenpiEnabled) {
      const unavailablePage = await browser.newPage({ viewport: { width, height: 844 } })
      await unavailablePage.route('**/api/home.json', (route) => route.fulfill({ status: 500, body: '{}' }))
      await unavailablePage.goto(baseUrl, { waitUntil: 'networkidle' })
      await unavailablePage.getByRole('button', { name: '陈皮', exact: true }).click()
      await unavailablePage.getByRole('heading', { name: '市场走访参考', exact: true }).waitFor()
      assert.equal(await unavailablePage.locator('.chenpi-card').count() > 0, true, '金银快照不可用时仍可查看陈皮调研快照')
      await unavailablePage.close()
    } else {
      const direct = await browser.newPage({ viewport: { width, height: 844 } })
      for (const route of ['?view=chenpi', '#chenpi']) {
        await direct.goto(new URL(route, baseUrl).href)
        await direct.getByRole('heading', { name: '黄金摘要', exact: true }).waitFor()
        assert.equal(await direct.locator('[data-view="chenpi"], .chenpi-card').count(), 0)
        assert.equal(await direct.locator('.bottom-nav [aria-current="page"]').getAttribute('data-view'), 'home')
      }
      const nav = direct.locator('.bottom-nav')
      assert.deepEqual(await nav.getByRole('button').allTextContents(), ['⌂首页', '○黄金', '◇白银', '↔汇率', '◈油价'])
      assert.equal(await nav.evaluate((bar) => {
        const buttons = [...bar.querySelectorAll('button')]
        const widths = buttons.map((button) => button.getBoundingClientRect().width)
        const padding = getComputedStyle(bar)
        const space = bar.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight)
        return Math.max(...widths) - Math.min(...widths) < 1 &&
          Math.abs(widths.reduce((sum, value) => sum + value, 0) - space) < 1
      }), true, '五个导航按钮应等宽并占满导航栏')
      await assertBottomNavigation(direct)
      await direct.screenshot({ path: resolve(outputDirectory, `five-nav-${width}.png`) })
      const pathResponse = await direct.goto(new URL('chenpi', baseUrl).href)
      assert.equal(pathResponse.status(), 404)
      await direct.close()
    }
  }
} finally {
  await browser.close()
}
