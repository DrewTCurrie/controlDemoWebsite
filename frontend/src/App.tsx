import { useState } from "react";
import PidDemo from "./pages/PidDemo";
import UnitsDemo from "./pages/UnitsDemo";

type Tab = "pid" | "units";

export default function App() {
  const [tab, setTab] = useState<Tab>("pid");

  return (
    <div className="min-h-full flex flex-col">
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center gap-4 flex-wrap">
          <h1 className="text-lg font-semibold text-white">
            Controls Demo
            <span className="text-slate-400 font-normal"> · FRC Software Training</span>
          </h1>
          <nav className="ml-auto flex gap-1 rounded-lg bg-slate-800 p-1">
            <TabButton active={tab === "pid"} onClick={() => setTab("pid")}>
              PID + Feedforward
            </TabButton>
            <TabButton active={tab === "units"} onClick={() => setTab("units")}>
              Units &amp; Frames
            </TabButton>
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-4">
        {tab === "pid" ? <PidDemo /> : <UnitsDemo />}
      </main>

      <footer className="border-t border-slate-800 text-center text-xs text-slate-500 py-3">
        No accounts, no cookies, nothing stored. Refreshing the page resets everything.
      </footer>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={
        "px-3 py-1.5 rounded-md text-sm font-medium transition-colors " +
        (active ? "bg-sky-600 text-white" : "text-slate-300 hover:text-white")
      }
    >
      {children}
    </button>
  );
}
