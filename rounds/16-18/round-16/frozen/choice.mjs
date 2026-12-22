import { reflectOnExperience } from './appraisal.mjs'

function actionMap(actions) {
  if (!Array.isArray(actions)) throw new Error('actions must be an array')
  const byId = new Set()
  const byGoal = new Map()
  for (const action of actions) {
    const id = typeof action?.id === 'string' ? action.id.trim() : ''
    if (!id || byId.has(id)) throw new Error('action ids must be non-empty and unique')
    if (!['thought', 'unfinished'].includes(action?.goal) || byGoal.has(action.goal)) {
      throw new Error('action goals must be thought/unfinished and unique')
    }
    byId.add(id)
    byGoal.set(action.goal, action)
  }
  return byGoal
}

export function choiceFromAppraisal({ appraisal, actions } = {}) {
  const byGoal = actionMap(actions)
  const tradeoff = appraisal?.tradeoff
  if (tradeoff?.kind !== 'forced_choice') {
    return { status: 'noop', actionId: null, reason: 'no_supported_choice', evidence: [] }
  }
  const action = byGoal.get(tradeoff.kept)
  if (!action) return { status: 'noop', actionId: null, reason: 'no_action_for_kept_goal', evidence: [] }
  const evidence = (appraisal.nowEffects || [])
    .filter(item => item.goal === tradeoff.kept || item.goal === tradeoff.sacrificed)
    .flatMap(item => item.basis)
  return {
    status: 'chosen', actionId: action.id, goal: tradeoff.kept,
    tradeoff: { kept: tradeoff.kept, sacrificed: tradeoff.sacrificed }, evidence,
  }
}

export async function reflectAndChoose({ actions, ...options } = {}) {
  actionMap(actions)
  const reflected = await reflectOnExperience(options)
  if (reflected.status !== 'reflected') return { ...reflected, actionId: null }
  return {
    ...reflected,
    choice: choiceFromAppraisal({ appraisal: reflected.appraisal, actions }),
  }
}
