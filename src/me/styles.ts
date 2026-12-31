// Every selector stays under .atoll-me, so nothing leaks into Buzz.
export const styles = `
.atoll-me{--am-text:var(--text-standard,CanvasText);--am-subtle:var(--text-subtle,light-dark(#737373,#a3a3a3));--am-line:var(--border-standard,rgba(127,127,127,.28));--am-fill:var(--surface-inset,rgba(127,127,127,.12));--am-radius:8px;color:var(--am-text);font-family:var(--font-sans,system-ui,sans-serif);font-size:14px;line-height:1.45;min-width:0;overflow-wrap:anywhere}
.atoll-me *{box-sizing:border-box}
.atoll-me.page{height:100%;overflow-y:auto;padding:18px 16px}
.atoll-me .stack{display:flex;flex-direction:column;gap:12px;min-width:0;max-width:640px}
.atoll-me .stack.wide{max-width:none}
.atoll-me h2,.atoll-me h3,.atoll-me h4,.atoll-me p{margin:0}
.atoll-me h3{font-size:20px;font-weight:500;line-height:1.2}
.atoll-me h4{font-size:18px;font-weight:500;line-height:1.3}
.atoll-me .sub{color:var(--am-subtle)}
.atoll-me .s{font-size:13px}
.atoll-me .xs{font-size:12px}
.atoll-me .pre{white-space:pre-wrap}
.atoll-me .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.atoll-me .push{margin-left:auto}
.atoll-me .btn,.atoll-me .entry button{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:8px 20px;border:0;border-radius:34px;background:var(--am-fill);color:var(--am-text);font-family:inherit;font-size:14px;font-weight:500;line-height:1.3;text-decoration:none;cursor:pointer}
.atoll-me .btn.main,.atoll-me .entry button{background:var(--affordance-prominent,CanvasText);color:var(--text-on-prominent,Canvas)}
.atoll-me .btn.sm{min-height:32px;padding:5px 14px}
.atoll-me .btn.danger{background:var(--affordance-danger,rgba(220,38,38,.14));color:var(--text-danger,light-dark(#b4232a,#ff9592))}
.atoll-me .btn:disabled{opacity:.45;cursor:default}
.atoll-me .lnk{display:inline-flex;align-items:center;font-size:13px;color:var(--am-subtle);text-underline-offset:2px}
.atoll-me a{color:inherit}
.atoll-me :focus-visible{outline:2px solid var(--am-text);outline-offset:2px}
.atoll-me .tabs{display:flex;gap:4px;overflow-x:auto;margin:0 -4px;padding:4px}
.atoll-me .tab{appearance:none;border:0;background:none;color:var(--am-subtle);font-family:inherit;font-size:13px;font-weight:500;padding:7px 9px;border-radius:34px;white-space:nowrap;cursor:pointer}
.atoll-me .tab[aria-selected=true]{background:var(--am-fill);color:var(--am-text)}
.atoll-me .card{display:block;width:100%;border:1px solid var(--am-line);border-radius:var(--am-radius);background:var(--surface-panel,transparent);padding:10px 12px;color:inherit;font:inherit;text-align:left}
.atoll-me button.card{appearance:none;cursor:pointer}
.atoll-me .card.old{opacity:.6}
.atoll-me .card .t{display:block;font-weight:500;line-height:1.35;margin:4px 0}
.atoll-me .meta{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--am-subtle);flex-wrap:wrap}
.atoll-me .meta b{font-weight:600}
.atoll-me .acts{margin-top:8px}
.atoll-me .dot{width:8px;height:8px;border-radius:99px;flex:none;display:inline-block}
.atoll-me .late{color:var(--text-danger,light-dark(#b4232a,#ff9592));font-weight:500}
.atoll-me .list{display:grid;gap:8px;grid-template-columns:minmax(0,1fr)}
.atoll-me .grp{font-size:13px;font-weight:600;margin-top:4px}
.atoll-me .grp span{font-weight:400;color:var(--am-subtle)}
.atoll-me .note{border-radius:12px;padding:10px 12px;font-size:13px;background:var(--surface-inset,rgba(127,127,127,.06));border:1px solid var(--am-line)}
.atoll-me .note.bad{background:var(--affordance-danger,rgba(220,38,38,.14));color:var(--text-danger,light-dark(#b4232a,#ff9592));border-color:transparent}
.atoll-me .note.warn{background:rgba(245,158,11,.14);color:var(--text-warning,light-dark(#8a5a00,#ffe7b3));border-color:transparent}
.atoll-me .note .btn{margin-top:8px}
.atoll-me .steps{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.atoll-me .steps li{display:grid;grid-template-columns:26px minmax(0,1fr);gap:10px}
.atoll-me .steps .n{width:26px;height:26px;border-radius:99px;background:var(--am-fill);display:grid;place-items:center;font-size:13px;font-weight:600}
.atoll-me .steps .btn,.atoll-me .steps .entry button{margin-top:8px}
.atoll-me .fields{margin:0;display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 14px;align-items:center;border:1px solid var(--am-line);border-radius:var(--am-radius);background:var(--surface-panel,transparent);padding:10px 12px;font-size:13px}
.atoll-me .fields dt{font-size:12px;color:var(--am-subtle)}
.atoll-me .fields dd{margin:0;min-width:0}
.atoll-me .msg{margin-top:4px;font-size:12px}
.atoll-me .ok{color:var(--text-success,light-dark(#1e6a49,#7ce2b0))}
.atoll-me .err{color:var(--text-danger,light-dark(#b4232a,#ff9592))}
.atoll-me select,.atoll-me input[type=date],.atoll-me textarea{font-family:inherit;font-size:13px;color:inherit;background:var(--surface-base,transparent);border:1px solid var(--am-line);border-radius:6px;padding:5px 6px;max-width:100%}
.atoll-me .pill{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--am-line);border-radius:999px;padding:0 0 0 10px}
.atoll-me .pill button{appearance:none;border:0;background:none;color:inherit;font-family:inherit;font-size:16px;cursor:pointer;width:32px;height:32px;border-radius:99px}
.atoll-me .ask{border:0;margin:0;padding:0;display:grid;gap:8px;min-width:0;grid-template-columns:minmax(0,1fr)}
.atoll-me .ask legend{font-weight:500;padding:0;margin-bottom:8px}
.atoll-me .opt{border:1px solid var(--am-line);border-radius:12px;padding:11px 12px}
.atoll-me .opt label{display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;cursor:pointer}
.atoll-me .opt input{margin:2px 0 0;width:18px;height:18px;accent-color:var(--am-text)}
.atoll-me .opt.on{border-color:var(--am-text);background:var(--surface-inset,rgba(127,127,127,.06))}
.atoll-me .opt .desc{display:block}
.atoll-me .rec{display:inline-block;font-size:12px;font-weight:500;padding:1px 8px;border-radius:99px;background:var(--am-fill);margin-left:6px;white-space:nowrap}
.atoll-me textarea{display:block;width:100%;min-height:76px;font-size:16px;margin-top:8px}
.atoll-me .hint{font-size:12px;color:var(--am-subtle)}
.atoll-me .sep{border-top:1px solid var(--am-line);padding:8px 0}
.atoll-me .linkcard{display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:520px}
@media (pointer:coarse){
.atoll-me .btn,.atoll-me .btn.sm,.atoll-me .entry button,.atoll-me .tab,.atoll-me select,.atoll-me input[type=date],.atoll-me .lnk,.atoll-me .opt label{min-height:44px}
.atoll-me select,.atoll-me input[type=date]{font-size:16px}
.atoll-me .pill button{width:44px;height:44px}
}
`;
