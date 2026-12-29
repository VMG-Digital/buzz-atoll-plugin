// Local page to look at each state with invented data. Not part of the plugin.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { createFake, FAKE_NOW, SCENARIOS } from "./fake";
import { createScreens } from "./screens";
import { createSession, type Session } from "./session";

const VIEWS = ["Atoll page", "Task panel", "Decision", "Settings", "Link card, not connected", "Gallery"] as const;
type View = (typeof VIEWS)[number];

/** What a person does in a frame to reach the state it is there to show. */
type Steps = (session: Session, frame: HTMLElement) => Promise<void>;
type Shot = { name: string; view: View; decision?: string; steps?: Steps };

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 100));
async function press(frame: HTMLElement, label: string) {
  [...frame.querySelectorAll("button")].find((b) => b.textContent?.startsWith(label))?.click();
  await pause();
}
/** The disconnect question takes the focus, which would scroll the Gallery down to it. */
function stayAtTop() {
  (document.activeElement as HTMLElement | null)?.blur();
  document.documentElement.scrollTop = 0;
}

const changeDate: Steps = (session) => session.changeTask(207, { dueDate: "2027-01-02" });
const sendAnswer: Steps = (session) => {
  session.choose("d-214", "q1", { value: "weekly" });
  return session.send("d-214");
};

const PAGE: Shot = { name: "Atoll page", view: "Atoll page" };
const ASSIGNED: Shot = { name: "Assigned to me", view: "Atoll page", steps: (_, frame) => press(frame, "Assigned to me") };
const TASK: Shot = { name: "Task panel", view: "Task panel" };
const DECISION: Shot = { name: "Decision", view: "Decision" };
const SETTINGS: Shot = { name: "Settings", view: "Settings" };
const CARD: Shot = { name: "Link card, not connected", view: "Link card, not connected" };

/** The views that show something of their own in each scenario. */
const GALLERY: Record<string, Shot[]> = {
  connected: [
    PAGE, ASSIGNED, TASK, DECISION,
    { ...DECISION, name: "Decision, approval", decision: "d-198" },
    { ...DECISION, name: "Decision, more than one choice", decision: "d-176" },
    SETTINGS,
    { ...SETTINGS, name: "Settings, disconnect", steps: async (_, frame) => { await press(frame, "Disconnect"); stayAtTop(); } },
  ],
  not_connected: [PAGE, CARD],
  offline: [PAGE, ASSIGNED, TASK, DECISION, SETTINGS],
  offline_first: [PAGE, SETTINGS],
  read_only: [PAGE, TASK, DECISION],
  forbidden: [{ ...TASK, steps: changeDate }],
  unknown: [{ ...TASK, steps: changeDate }, { ...DECISION, steps: sendAnswer }],
  not_saved: [{ ...TASK, steps: changeDate }],
  changed: [{ ...DECISION, steps: sendAnswer }],
  answered: [{ ...DECISION, steps: sendAnswer }],
  disconnect_fails: [{
    ...SETTINGS,
    steps: async (_, frame) => { await press(frame, "Disconnect"); await press(frame, "Disconnect"); stayAtTop(); },
  }],
};

function World({ scenario, view, decision = "d-214", steps }: { scenario: string; view: View; decision?: string; steps?: Steps }) {
  const frame = React.useRef<HTMLDivElement>(null);
  const [world] = React.useState(() => {
    const chosen = SCENARIOS.find((s) => s.id === scenario) ?? SCENARIOS[0];
    const fake = createFake(React, { code: chosen.code });
    chosen.setup?.(fake);
    const session = createSession({ client: fake.client, connection: fake.connection, now: () => FAKE_NOW });
    const screens = createScreens(React, {
      session,
      client: fake.client,
      connection: fake.connection,
      openUrl: (url) => { window.alert(`Would open ${url}`); },
      now: () => FAKE_NOW,
    });
    return { chosen, fake, session, screens };
  });
  React.useEffect(() => {
    void (async () => {
      await world.session.check();
      await world.chosen.after?.(world.fake, world.session);
      if (!steps) return;
      await pause(); // The view has drawn and opened its task or decision.
      if (frame.current) await steps(world.session, frame.current);
    })();
  }, [world]);

  const { AtollPage, TaskView, DecisionView, SettingsView, DisconnectedLinkCard } = world.screens;
  function content() {
    if (view === "Task panel") return <TaskView number={207} />;
    if (view === "Decision") return <DecisionView id={decision} />;
    if (view === "Settings") return <SettingsView />;
    if (view === "Link card, not connected") return <div style={{ padding: 16 }}><DisconnectedLinkCard /></div>;
    return <AtollPage board={<p>The board of today's plugin shows here.</p>} />;
  }
  return <div ref={frame} style={{ height: "100%" }}>{content()}</div>;
}

const FRAME = { maxWidth: "100%", border: "1px solid rgba(127,127,127,.5)", borderRadius: 16, overflow: "hidden" };

/** Every scenario side by side. Each frame is as high as its content. */
function Gallery() {
  return (
    <div style={{ justifySelf: "stretch", display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 392px), 392px))", justifyContent: "center", alignItems: "start" }}>
      {SCENARIOS.flatMap((scenario) => (GALLERY[scenario.id] ?? [PAGE]).map((shot) => {
        const label = `${scenario.title} · ${shot.name}`;
        return (
          <figure key={label} aria-label={label} style={{ margin: 0, minWidth: 0 }}>
            <figcaption style={{ marginBottom: 6, fontWeight: 600 }}>{label}</figcaption>
            <div style={{ ...FRAME, width: 390 }}>
              <World scenario={scenario.id} view={shot.view} decision={shot.decision} steps={shot.steps} />
            </div>
          </figure>
        );
      }))}
    </div>
  );
}

function Preview() {
  const [scenario, setScenario] = React.useState("connected");
  const [view, setView] = React.useState<View>(window.location.hash ? "Atoll page" : "Gallery");
  const [width, setWidth] = React.useState(390);
  const gallery = view === "Gallery";
  return (
    <div style={{ display: "grid", gap: 12, justifyItems: "center", padding: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <label>
          Scenario{" "}
          <select value={scenario} disabled={gallery} onChange={(e) => setScenario(e.currentTarget.value)}>
            {SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
        <label>
          View{" "}
          <select value={view} onChange={(e) => setView(e.currentTarget.value as View)}>
            {VIEWS.map((v) => <option key={v}>{v}</option>)}
          </select>
        </label>
        <label>
          Width{" "}
          <select value={width} disabled={gallery} onChange={(e) => setWidth(Number(e.currentTarget.value))}>
            <option value={390}>390 px</option>
            <option value={420}>420 px</option>
          </select>
        </label>
      </div>
      {gallery ? <Gallery /> : (
        <div style={{ ...FRAME, width, height: 760 }}>
          <World key={`${scenario}/${view}`} scenario={scenario} view={view} />
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
