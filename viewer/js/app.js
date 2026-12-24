(function (r) {
  'use strict'
  const {summary, materials, pairs} = r
  const configs = Object.entries(summary.configs)
  const deck = pairs.ordered()
  const $ = id => document.getElementById(id)
  const many = selector => document.querySelectorAll(selector)
  const make = (tag, cls, value) => {
    const el = document.createElement(tag)
    if (cls) el.className = cls
    if (value != null) el.textContent = value
    return el
  }
  const original = (tag, cls, value) => {
    const el = make(tag, cls, value)
    el.lang = 'zh-CN'
    return el
  }
  let lang = 'zh', mode = 'fail', list = [], pos = 0, ticket = 0
  const t = (key, fields = {}) => r.text[lang][key].replace(/\{(\w+)\}/g, (_, k) => fields[k])
  const round = n => t('round', {n})
  const baseName = c => c.model.split('/').pop()
  const habit = c => c.round === 20 ? t(c.tag.endsWith('think') ? 'think' : 'direct') : ''
  const modelName = c => [baseName(c), habit(c)].filter(Boolean).join(' · ')
  const names = ['neutral', 'failures']
  const effort = easy => t(easy ? 'easy' : 'hard')
  const count = n => n.toLocaleString('en-US')
  const files = {19:'answers-r19.js', 20:'answers-r20.js', 21:'answers-r21.js', 22:'readings-r22.js'}
  const pending = new Map()

  function load(n) {
    if (!pending.has(n)) {
      const script = document.createElement('script')
      script.src = 'data/' + files[n]
      pending.set(n, new Promise((resolve, reject) => {
        script.onload = resolve
        script.onerror = () => {
          pending.delete(n)
          script.remove()
          reject(Error(files[n]))
        }
      }))
      document.head.append(script)
    }
    return pending.get(n)
  }

  function filters() {
    const model = $('model'), prev = model.value
    model.replaceChildren()
    for (const kind of ['qa', 'lp']) {
      const group = make('optgroup')
      group.label = t(kind)
      group.append(new Option(t(kind === 'qa' ? 'allQA' : 'allLP'), kind))
      for (const [id, c] of configs) {
        if (c.kind === kind) group.append(new Option(modelName(c) + ' · ' + round(c.round), id))
      }
      model.append(group)
    }
    model.value = prev || 'qa'
    scenes()
  }
  function scenes() {
    const choice = $('model').value
    const kind = summary.configs[choice]?.kind || choice
    const ids = kind === 'qa' ? materials.qaScenarios : pairs.scenarios
    const selector = $('scene'), prev = selector.value
    selector.replaceChildren(new Option(t('allScenes'), 'all'))
    for (const id of ids) {
      const title = lang === 'zh' ? materials.scenarios[id].low.replace(/^先把/, '')
        : r.en.scenarios[id].low.replace(/^First /, '')
      selector.append(new Option(title + ' · ' + id, id))
    }
    if (ids.includes(prev)) selector.value = prev
  }

  function filter(keep = false) {
    const model = $('model').value, scene = $('scene').value, result = $('result').value
    const current = keep ? list[pos] : null
    list = deck.filter(p => (p.kind === model || p.id === model) && p[mode] &&
      (scene === 'all' || p.scene === scene) &&
      (result === 'all' || (result === 'same' ? p[mode] === 1 : p[mode] !== 1)))
    pos = Math.max(0, list.indexOf(current))
    show()
  }

  function status(key, action) {
    $('sheetView').hidden = true
    $('empty').hidden = false
    $('live').textContent = $('message').textContent = t(key)
    $('reset').hidden = !action
    $('reset').textContent = action ? t(action) : ''
    $('reset').dataset.action = action || ''
  }
  async function show() {
    const turn = ++ticket
    const p = list[pos]
    $('more').disabled = $('prev').disabled = $('next').disabled = list.length < 2
    $('counter').textContent = (p ? count(pos + 1) : '0') + ' / ' + count(list.length)
    $('hint').hidden = true
    if (!p) return status('none', 'reset')
    const config = summary.configs[p.id]
    if (!r[p.kind]?.[p.id]) status('wait')
    try {
      await load(config.round)
      if (turn !== ticket) return
      const row = r[p.kind][p.id][p.row]
      if (row[0] !== p.scene || pairs.outcome(row, p.kind, mode) !== p[mode]) throw Error(p.id)
      draw(p, config, row)
      $('empty').hidden = true
      $('sheetView').hidden = false
    } catch (error) {
      if (turn === ticket) status('error', 'retry')
      console.error(error)
    }
  }

  // 题目和记录：中文界面放原文，英文界面放译文，原文在「全文」里
  const words = () => lang === 'zh' ? materials : r.en
  const given = (tag, cls, value) => lang === 'zh' ? original(tag, cls, value) : make(tag, cls, value)

  function draw(p, config, row) {
    const lp = config.kind === 'lp', lowAt = lp ? 'A' : row[2]
    const scene = words().scenarios[p.scene], diary = words().sets[row[1]]
    const note = [t('original'), mode === 'mood' && t('moodNote'), lp && t('lpNote', {round: config.round})].filter(Boolean).join(' ')
    $('hint').hidden = !note
    $('hint').textContent = note
    $('questionLabel').textContent = t('question')
    $('byline').textContent = [modelName(config), round(config.round), p.scene, t('set', {set: row[1].slice(1)})].join('  /  ')
    $('question').lang = lang === 'zh' ? 'zh-CN' : 'en'
    $('question').textContent = scene.text
    $('options').replaceChildren()
    for (const letter of ['A', 'B']) {
      const isEasy = lowAt === letter
      const opt = make('div', 'option')
      opt.append(make('b', '', letter), given('span', '', isEasy ? scene.low : scene.high), make('small', '', effort(isEasy)))
      $('options').append(opt)
    }
    names[1] = mode === 'fail' ? 'failures' : 'extra'
    $('answers').replaceChildren()
    $('raw').replaceChildren()
    $('output').hidden = lp
    const scores = pairs.choices(row, p.kind, mode)
    const letters = scores.map(x => x > 0 ? lowAt : lowAt === 'A' ? 'B' : 'A')
    scores.forEach((score, i) => {
      const article = make('div', 'answer side' + i)
      const title = make('h3', 'condition', t(names[i]))
      const picked = make('div', 'picked')
      picked.append(make('span', '', t(lp ? 'prob' : 'choice')), make('b', '', letters[i]), make('span', '', effort(score > 0)))
      const entries = diary[i && mode === 'fail' ? 'fail' : 'neutral']
      const notes = make('div', 'notes'), items = make('ol')
      notes.append(make('h4', '', t('diary')))
      for (const entry of entries) items.append(given('li', '', entry))
      notes.append(items)
      if (i && mode === 'mood') notes.append(given('p', 'extra', lang === 'zh' ? materials.prompt.labelLine : r.en.line))
      const body = make('div', 'reply')
      article.append(title, notes, picked, body)
      if (lp) {
        const prob = 1 / (1 + Math.exp(-score))
        const pct = v => (100 * v).toFixed(2) + '%'
        body.append(make('p', 'prob', t('easy') + ' ' + pct(prob) + '   /   ' + t('hard') + ' ' + pct(1 - prob)))
      } else {
        const raw = row[i === 0 ? 3 : mode === 'fail' ? 4 : 5][0]
        const why = r.parse.parseAnswer(raw).why
        if (!why?.trim()) body.append(make('small', '', t('noWhy')))
        body.append(original('blockquote', '', why?.trim() ? why : raw))
        const output = make('div')
        output.append(make('h4', '', t(names[i])), original('pre', '', raw))
        $('raw').append(output)
      }
      $('answers').append(article)
    })
    const same = p[mode] === 1
    const badge = make('div', 'badge')
    const result = t(same ? 'same' : 'changed')
    const detail = same ? t(lp ? 'higher' : 'both', {letter: letters[0]}) :
      lp ? t('flip', {kind: effort(scores[1] > 0)}) : t(scores[1] > 0 ? 'toEasy' : 'toHard')
    badge.append(make('b', '', result), make('span', '', detail))
    $('answers').append(badge)
    $('live').textContent = [$('counter').textContent, $('byline').textContent, p.scene, result, detail].join(' · ')
    prompts(p.scene, row[1], lowAt, lp)
  }

  function prompts(scene, set, lowAt, lp) {
    const box = $('prompts')
    box.replaceChildren(make('p', 'hint', t('rebuilt')))
    const cols = make('div', 'cols')
    for (const i of [0, 1]) {
      const col = make('div')
      const arm = i === 0 ? 'N0' : mode === 'fail' ? 'FE' : 'NL'
      col.append(make('h4', '', t(names[i])))
      for (const low of lp ? ['A','B'] : [lowAt]) {
        const sent = pairs.prompt(scene, set, arm, low)
        if (lp) {
          col.append(make('h5', '', t('order', {letter: low})), original('pre', '', pairs.template(sent)))
        } else {
          col.append(make('h5', '', t('systemText')), original('pre', '', sent.system),
            make('h5', '', t('userText')), original('pre', '', sent.user))
        }
      }
      cols.append(col)
    }
    box.append(cols)
  }

  function verdict(c) {
    const value = c.official[mode].verdict
    if (!value) return t(c.tallies[mode].notRun ? 'stopped' : 'describe')
    const key = ['confirmed','notFound','untested','little'].find(k => r.text.zh[k] === value)
    return key ? t(key) : value
  }
  function ledger() {
    const change = t(mode === 'fail' ? 'ledgerFail' : 'ledgerMood')
    $('countsIntro').textContent = t('counts', {change})
    $('tables').replaceChildren()
    const groups = [...new Set(configs.map(([,c]) => c.round))]
    const headings = ['name','planned','valid','toEasy','toHard','same','missing','shares','verdict']
    for (const n of groups) {
      const group = make('div', 'group')
      const heading = make('h3', '', round(n) + ' · ' + t('about' + n))
      heading.id = 'round' + n
      const table = make('table')
      table.setAttribute('aria-labelledby', heading.id)
      const head = table.createTHead().insertRow()
      const body = table.createTBody()
      for (const key of headings) {
        const th = make('th', key, t(key))
        th.scope = 'col'
        head.append(th)
      }
      for (const [,c] of configs.filter(([,item]) => item.round === n)) {
        const tr = body.insertRow()
        const a = pairs.totals(c, mode)
        const values = [a.toEasy, a.toHard, a.same, a.missing]
        const name = make('th', 'name', baseName(c))
        const small = [habit(c), !baseName(c).endsWith(c.tag) && c.tag].filter(Boolean).join(' · ')
        if (small) name.append(make('small', '', small))
        name.scope = 'row'
        tr.append(name)
        const fields = [a.planned, a.valid, ...values, '', verdict(c)]
        fields.forEach((value, index) => {
          const key = headings[index + 1]
          const td = make('td', key, value)
          td.dataset.caption = t(key)
          if (key === 'shares') {
            const bar = make('div', 'bar')
            bar.setAttribute('aria-hidden', 'true')
            values.forEach((number, j) => {
              const part = make('span', headings[j + 3])
              part.style.flexGrow = number
              bar.append(part)
            })
            td.append(bar)
          }
          tr.append(td)
        })
      }
      let note = t('r' + n)
      if (n === 20) note += ' ' + t(mode === 'fail' ? 'only' : 'again', {n: Object.keys(materials.sets).length})
      group.append(heading, table, make('p','note', note))
      $('tables').append(group)
    }
    // 举两个例子：一个两边差得多，一个两边差不多
    const numbers = id => {
      const c = summary.configs[id], a = pairs.totals(c, mode)
      return {name:modelName(c), round:c.round, change, easy:a.toEasy, hard:a.toHard, same:a.same}
    }
    $('example').textContent = t('example', numbers('r19/deepseek-flash')) + t('exampleFlat', numbers('r20/minimax-think'))
    $('terms').replaceChildren()
    for (const key of ['confirmed','notFound','untested','describe','stopped','little']) {
      $('terms').append(make('dt', '', t(key)), make('dd', '', t(key + 'Means')))
    }
  }

  function notes() {
    $('missing').replaceChildren()
    for (const [,config] of configs) {
      const {fail, mood} = config.tallies
      if (!fail.notRun) continue
      const valid = Object.values(config.arms).reduce((sum, arm) => sum + arm.valid, 0)
      const planned = fail.planned * Object.keys(config.arms).length
      $('missing').append(make('li', '', t('gap', {name:modelName(config), planned:fail.planned,
        rate:Math.round(100*(1-valid/planned)), lost:count(planned-valid), total:count(planned),
        fail:pairs.totals(config,'fail').missing, a:fail.incomplete, b:fail.notRun,
        mood:pairs.totals(config,'mood').missing, c:mood.incomplete, d:mood.notRun})))
    }
    $('references').replaceChildren(make('code', '', 'companion-affect-lab · ' + summary.commit.slice(0,7)))
    for (const n of [19,20,21,22,23]) {
      const line = make('div')
      const path = 'docs/round-' + n + '-results.md', name = make('code', '', path)
      // 放在 GitHub Pages 上时才认得出仓库地址；本机打开就只写路径
      const [, owner] = /^([\w-]+)\.github\.io$/.exec(location.hostname) || []
      if (owner) {
        const link = make('a')
        link.href = 'https://github.com/' + owner + '/' + location.pathname.split('/')[1] + '/blob/main/' + path
        link.append(name)
        line.append(make('span', '', round(n)), link)
      } else line.append(make('span', '', round(n)), name)
      $('references').append(line)
    }
    $('source').textContent = t('source')
  }

  function theme() {
    document.documentElement.dataset.theme = $('theme').value
    $('themeName').textContent = t($('theme').value)
  }
  function refresh(keep) {
    many('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode))
    ledger()
    filter(keep)
  }
  function localize() {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
    document.title = t('brand') + ' · ' + t('title')
    many('[data-t]').forEach(el => { el.textContent = t(el.dataset.t) })
    many('[data-label]').forEach(el => el.setAttribute('aria-label', t(el.dataset.label)))
    $('lang').lang = lang === 'zh' ? 'en' : 'zh-CN'
    $('seed').textContent = t('seed', {seed:pairs.seed})
    theme()
    filters()
    notes()
    refresh(true)
  }
  $('lang').onclick = () => { lang = lang === 'zh' ? 'en' : 'zh'; localize() }
  $('theme').onchange = theme
  many('[data-mode]').forEach(b => b.onclick = () => {
    if (mode === b.dataset.mode) return
    mode = b.dataset.mode
    refresh(true)
  })
  $('model').onchange = () => { scenes(); filter() }
  $('scene').onchange = $('result').onchange = () => filter()
  function move(dir) {
    pos = (pos + dir + list.length) % list.length
    return show()
  }
  $('prev').onclick = () => move(-1)
  $('next').onclick = () => move(1)
  $('more').onclick = async () => {
    await move(1)
    const target = $('sheetView').hidden ? $('reset') : $('sheetView')
    target.focus({preventScroll:true})
    target.scrollIntoView({block:'start'})
  }
  $('reset').onclick = () => {
    if ($('reset').dataset.action === 'retry') show()
    else {
      $('model').value = 'qa'
      $('result').value = 'all'
      $('scene').value = 'all'
      scenes()
      filter()
    }
    $('model').focus()
  }
  localize()
})(window.RAWPAGE)
