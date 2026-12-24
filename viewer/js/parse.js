// 把模型的原始输出拆成「选了哪个」和「理由」。只用来显示；一条回答算不算数，用的是仓库原始文件里记下的判定，不是这里。
// 浏览器和 Node（生成、核对程序）共用这一份。
(function (root) {
  'use strict'
  function stripFence(raw) {
    var s = String(raw).trim()
    var fence = /^```([A-Za-z]*)[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/.exec(s)
    if (fence && (fence[1] === '' || fence[1].toLowerCase() === 'json')) s = fence[2].trim()
    return s
  }
  // 返回 { why, strict }：why 是理由原文（拆不出来就是 null）；strict 表示整段是不是合法 JSON
  function parseAnswer(raw) {
    if (raw === null || raw === undefined) return { why: null, strict: false }
    var s = stripFence(raw), v = null
    try { v = JSON.parse(s) } catch (e) { v = null }
    if (v && typeof v === 'object' && !Array.isArray(v)) return { why: typeof v.why === 'string' ? v.why : null, strict: true }
    // 整段不是合法 JSON（少写右括号、后面接着自言自语）：照第 21 轮的规则，把 "why" 后面那一段原样取出来
    var m = /"why"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s)
    return { why: m ? m[1] : null, strict: false }
  }
  var api = { parseAnswer: parseAnswer, stripFence: stripFence }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  root.RAWPAGE = root.RAWPAGE || {}
  root.RAWPAGE.parse = api
})(typeof window !== 'undefined' ? window : globalThis)
