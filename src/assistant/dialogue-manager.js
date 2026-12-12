import { classifyCinemaIntent } from './intent-engine.js';
import { pendingChoiceActive, resolvePendingChoice, looksLikeChoiceReply } from './choice-resolver.js';

export function analyzeConversationTurn(rawText, context={}) {
  const pending=context?.pendingChoice || null;
  if(pendingChoiceActive(pending)) {
    const choice=resolvePendingChoice(rawText,pending);
    if(choice.matched) return { type:'choice', choice, pending };
    if(looksLikeChoiceReply(rawText)) return { type:'invalid_choice', pending };
  }
  const intent=classifyCinemaIntent(rawText,{context});
  return { type:'intent', ...intent };
}
