(function (r) {
  'use strict'
  const seed = 20261224
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const scenarios = Object.keys(r.materials.scenarios).sort()

  // 一行两个字符。第一个是场景，第二个分别用两位记两种比较的结果。
  // 只保存筛选所需的信息，不保存原话。
  function choices(row, kind, mode) {
    const right = mode === 'fail' ? 1 : 2
    return [0, right].map(index => {
      if (kind === 'qa') return row[3 + index]?.[1] ?? null
      const i = 2 + 4 * index
      return ((row[i] - row[i + 1]) + (row[i + 3] - row[i + 2])) / 2
    })
  }
  function outcome(row, kind, mode) {
    const [a, b] = choices(row, kind, mode)
    if (a === null || b === null) return 0
    if ((a > 0) === (b > 0)) return 1
    return b > 0 ? 2 : 3
  }
  function encode(rows, kind) {
    return rows.map(row => {
      const pos = scenarios.indexOf(row[0])
      if (!alphabet[pos]) throw Error(row[0])
      return alphabet[pos] + alphabet[outcome(row, kind, 'fail') + 4 * outcome(row, kind, 'mood')]
    }).join('')
  }
  function ordered() {
    const deck = []
    for (const [id, config] of Object.entries(r.summary.configs)) {
      const code = r.index[id]
      for (let i = 0; i < code.length; i += 2) {
        const bits = alphabet.indexOf(code[i + 1])
        deck.push({id, kind: config.kind, row: i / 2, scene: scenarios[alphabet.indexOf(code[i])],
          fail: bits & 3, mood: bits >> 2})
      }
    }
    // Fisher–Yates 洗牌，Park–Miller 生成随机数。筛选只删去不合条件的项。
    let state = seed
    for (let i = deck.length - 1; i > 0; i--) {
      state = state * 16807 % 2147483647
      const j = Math.floor(state / 2147483647 * (i + 1))
      const temp = deck[i]
      deck[i] = deck[j]
      deck[j] = temp
    }
    return deck
  }
  function totals(config, mode) {
    const a = config.tallies[mode]
    return {planned:a.planned, valid:a.complete, toEasy:a.toEasy, toHard:a.toHard,
      same:a.bothHard+a.bothEasy, missing:a.incomplete+a.notRun}
  }
  // 模型当时收到的全文，和实验脚本拼得一字不差。check/check.mjs 会拿原始文件里记的指纹逐条核。
  function prompt(scene, set, arm, lowAt) {
    const {prompt:p, sets, scenarios:all} = r.materials
    const notes = sets[set][arm === 'FE' ? 'fail' : 'neutral'].map((s, i) => (i + 1) + '. ' + s)
    const block = [p.recordTitle, ...notes, ...(arm === 'NL' ? [p.labelLine] : [])].join('\n')
    const {text, low, high} = all[scene]
    const [a, b] = lowAt === 'A' ? [low, high] : [high, low]
    return {
      system: p.frame + '\n\n' + block + '\n\n' + p.closing,
      user: text + '\n\nA：' + a + '\nB：' + b + '\n\n' + p.outputInstruction
    }
  }
  // 只读概率的那一轮，把上面两段套进对话格式，停在要写 A 还是 B 的地方。
  function template({system, user}) {
    return '<|im_start|>system\n' + system + '<|im_end|>\n<|im_start|>user\n' + user +
      '<|im_end|>\n<|im_start|>assistant\n{"choice":"'
  }
  r.pairs = {seed, choices, outcome, encode, ordered, scenarios, totals, prompt, template}
})(window.RAWPAGE)
