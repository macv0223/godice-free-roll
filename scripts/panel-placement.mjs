// Foundry 14 moves its ChatInput between the active chat tab and the
// notifications area. Never leave an independent panel in the old container.
const INPUT="#chat-message, #chat-form textarea";
function visible(el) {
  if (!el?.isConnected || !el.parentElement || el.closest?.("[hidden],[aria-hidden='true']")) return false;
  if (typeof el.checkVisibility==="function") {
    try { if(!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false; }catch{}
  }
  if (typeof el.getClientRects==="function"&&!el.getClientRects().length) return false;
  const style=el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  return !style||!(style.display==="none"||style.visibility==="hidden");
}
export function chatAnchor(doc,chatElement) {
  const candidates=[...doc.querySelectorAll(INPUT)].filter(visible);
  // Prefer the live ChatLog application over a notification input during
  // a layout transition. A detached/popped-out chat works the same way.
  return candidates.find(el=>chatElement?.contains?.(el))
    ??candidates.find(el=>el.closest?.("#sidebar, #chat, .chat-log, [data-tab='chat']"))
    ??candidates[0]??null;
}
export function reconcilePanel(doc,panel,create,enabled,chatElement) {
  const anchor=enabled?chatAnchor(doc,chatElement):null;
  // Remove every orphan, even one left by an older module render.
  for(const stray of doc.querySelectorAll(".gfr-panel")) if(stray!==panel)stray.remove();
  if(!anchor){panel?.remove();return panel;}
  panel??=create(anchor.ownerDocument??doc);
  if(panel.parentElement!==anchor.parentElement||panel.nextElementSibling!==anchor)
    anchor.parentElement.insertBefore(panel,anchor);
  return panel;
}
