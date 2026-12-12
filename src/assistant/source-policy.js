export const KNOWLEDGE_PRIORITY = Object.freeze({
  kinetike: 100,
  zentral_web: 90,
  zentral_config: 85,
  cinema_history: 80,
  external_verified: 60,
  external_unverified: 30
});

export function sourcePriority(source='') {
  return KNOWLEDGE_PRIORITY[source] ?? 0;
}

export function chooseKnowledge(candidates=[]) {
  return (candidates||[])
    .filter(row=>row && row.value != null)
    .sort((a,b)=>sourcePriority(b.source)-sourcePriority(a.source) || Number(b.confidence||0)-Number(a.confidence||0))[0] || null;
}

export function canExternalOverrideCinema() {
  // Deliberately false. Internet may supplement missing information, never replace
  // a verified Zentral/Kinetike fact.
  return false;
}
