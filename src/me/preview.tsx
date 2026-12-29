// Local page to look at each state with invented data. Not part of the plugin.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { createFake, FAKE_NOW, SCENARIOS } from "./fake";
import { createScreens } from "./screens";
import { createSession } from "./session";

const VIEWS = ["Atoll page", "Task panel", "Settings", "Link card, not connected"] as const;

function World({ scenario, view }: { scenario: string; view: string }) {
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
    })();
  }, [world]);

  const { AtollPage, TaskView, SettingsView, DisconnectedLinkCard } = world.screens;
  if (view === "Task panel") return <TaskView number={207} />;
  if (view === "Settings") return <SettingsView />;
  if (view === "Link card, not connected") return <div style={{ padding: 16 }}><DisconnectedLinkCard /></div>;
  return <AtollPage board={<p>The board of today's plugin shows here.</p>} />;
}

function Preview() {
  const [scenario, setScenario] = React.useState("connected");
  const [view, setView] = React.useState<string>(VIEWS[0]);
  const [width, setWidth] = React.useState(390);
  return (
    <div style={{ display: "grid", gap: 12, justifyItems: "center", padding: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <label>
          Scenario{" "}
          <select value={scenario} onChange={(e) => setScenario(e.currentTarget.value)}>
            {SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
        <label>
          View{" "}
          <select value={view} onChange={(e) => setView(e.currentTarget.value)}>
            {VIEWS.map((v) => <option key={v}>{v}</option>)}
          </select>
        </label>
        <label>
          Width{" "}
          <select value={width} onChange={(e) => setWidth(Number(e.currentTarget.value))}>
            <option value={390}>390 px</option>
            <option value={420}>420 px</option>
          </select>
        </label>
      </div>
      <div style={{ width, maxWidth: "100%", height: 760, border: "1px solid rgba(127,127,127,.5)", borderRadius: 16, overflow: "hidden" }}>
        <World key={`${scenario}/${view}`} scenario={scenario} view={view} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
