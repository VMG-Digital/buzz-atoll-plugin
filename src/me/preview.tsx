// Local page to look at each state with invented data. Not part of the plugin.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { createAtollClient } from "./atoll";
import { createBoard } from "./board";
import { createChips } from "./chips";
import { createFakeServer, FAKE_NOW, ID, type FakeServer } from "./fake-server";
import { connectionFrom } from "./host";
import { SCENARIOS } from "./scenarios";
import { createScreens, unsupportedView } from "./screens";
import { createSession, type Session } from "./session";
import type { TaskChange } from "./types";

const VIEWS = ["Atoll page", "Task panel", "Decision", "Settings", "Link card, not connected", "Older Buzz", "Gallery"] as const;
type View = (typeof VIEWS)[number];

/** What a person does in a frame to reach the state it is there to show. */
type Steps = (session: Session, frame: HTMLElement, server: FakeServer) => Promise<void>;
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

const changeDate: Steps = (session) => session.changeTask(ID.task207, { dueDate: "2027-01-02" });
const change = (next: TaskChange): Steps => (session) => session.changeTask(ID.task207, next);
/** The answer to the change is lost, and someone else changes the field before "Check again". */
const overtaken: Steps = async (session, _, server) => {
  await session.changeTask(ID.task207, { status: "done" });
  server.control.task(207).status = "review";
  await session.checkTask(ID.task207, "status");
};
const sendAnswer: Steps = (session) => {
  session.choose(ID.d214, "q1", "weekly");
  return session.send(ID.d214);
};

const PAGE: Shot = { name: "Atoll page", view: "Atoll page" };
const ASSIGNED: Shot = { name: "Assigned to me", view: "Atoll page", steps: (_, frame) => press(frame, "Assigned to me") };
const TASK: Shot = { name: "Task panel", view: "Task panel" };
const DECISION: Shot = { name: "Decision", view: "Decision" };
const SETTINGS: Shot = { name: "Settings", view: "Settings" };
const CARD: Shot = { name: "Link card, not connected", view: "Link card, not connected" };
const OLD: Shot = { name: "Older Buzz", view: "Older Buzz" };
const BOARD: Shot = { name: "Board", view: "Atoll page", steps: (_, frame) => press(frame, "Board") };

/** The views that show something of their own in each scenario. */
const GALLERY: Record<string, Shot[]> = {
  connected: [
    PAGE, ASSIGNED, TASK, DECISION,
    { ...DECISION, name: "Decision, approval", decision: ID.d198 },
    { ...DECISION, name: "Decision, more than one choice", decision: ID.d176 },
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
  unavailable: [PAGE, SETTINGS, TASK],
  old_buzz: [OLD],
  limited: [PAGE, ASSIGNED],
  no_action: [{ ...TASK, steps: changeDate }],
  overtaken: [{ ...TASK, steps: overtaken }],
  sub_issues: [{ ...TASK, steps: change({ status: "done" }) }],
  refused: [{ ...TASK, steps: change({ assigneeIds: [] }) }],
  rejected: [{ ...TASK, steps: changeDate }],
  save_limited: [{ ...TASK, steps: change({ priority: 0 }) }],
  closed: [DECISION],
  answer_rejected: [{ ...DECISION, steps: sendAnswer }],
  answer_limited: [{ ...DECISION, steps: sendAnswer }],
  more: [DECISION],
  long: [TASK],
  many_tasks: [BOARD],
};

const UnsupportedView = unsupportedView(React);

function World({ scenario, view, decision = ID.d214, steps }: { scenario: string; view: View; decision?: string; steps?: Steps }) {
  const frame = React.useRef<HTMLDivElement>(null);
  const [world] = React.useState(() => {
    const chosen = SCENARIOS.find((s) => s.id === scenario) ?? SCENARIOS[0];
    const server = createFakeServer(React, { code: chosen.code });
    chosen.setup?.(server);
    const client = createAtollClient({ request: server.host.request, now: () => FAKE_NOW });
    const connection = connectionFrom(React, server.host)!;
    const session = createSession({ client, connection, now: () => FAKE_NOW });
    const screens = createScreens(React, {
      session,
      client,
      connection,
      openUrl: (url) => { window.alert(`Would open ${url}`); },
      now: () => FAKE_NOW,
    });
    const chips = createChips(React, { session, DisconnectedLinkCard: screens.DisconnectedLinkCard, now: () => FAKE_NOW });
    const Board = createBoard(React, { session, chips });
    return { chosen, server, session, screens, Board };
  });
  React.useEffect(() => {
    void (async () => {
      await world.session.check();
      await world.chosen.after?.(world.server, world.session);
      if (!steps) return;
      await pause(); // The view has drawn and opened its task or decision.
      if (frame.current) await steps(world.session, frame.current, world.server);
    })();
  }, [world]);

  const { AtollPage, TaskView, DecisionView, SettingsView, DisconnectedLinkCard } = world.screens;
  function content() {
    if (view === "Older Buzz") return <UnsupportedView />;
    if (view === "Task panel") return <TaskView taskRef={ID.task207} />;
    // With a way back, as on the page.
    if (view === "Decision") return <DecisionView id={decision} onBack={scenario === "closed" ? () => {} : undefined} />;
    if (view === "Settings") return <SettingsView />;
    if (view === "Link card, not connected") return <div style={{ padding: 16 }}><DisconnectedLinkCard /></div>;
    return <AtollPage board={(open) => <world.Board open={open} />} />;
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
