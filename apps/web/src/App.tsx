import type { Network } from "@kashf/core";
import { useCallback, useEffect, useState } from "react";
import { Flutes, Footer, Header, TopBar } from "./components/Shell.tsx";
import { CheckForm, CheckSection, useAttestations, type Target } from "./components/Check.tsx";
import { BooksCard, OwnBooksSection, useOwnBooks } from "./components/OwnBooks.tsx";
import { StudySection, VerifySection } from "./components/Study.tsx";
import { Kicker } from "./components/ui.tsx";
import { CONFIG, type WebConfig } from "./config.ts";
import { readPageState, writePageState, type PageState } from "./lib/url.ts";

export function App() {
  if (!CONFIG.ok) return <MissingConfig problems={CONFIG.problems} />;
  return <Page config={CONFIG.config} />;
}

function usePageState(config: WebConfig) {
  const [state, setState] = useState<PageState>(() => readPageState(window.location.search));
  const network: Network =
    state.network && config.networks[state.network] ? state.network : config.defaultNetwork;
  useEffect(() => {
    const search = writePageState({ ...state, network }, config.defaultNetwork);
    if (search !== window.location.search) {
      window.history.replaceState(null, "", `${window.location.pathname}${search}`);
    }
  }, [state, network, config.defaultNetwork]);
  const setNetwork = useCallback(
    (n: Network) => setState({ network: n, account: null, name: null }),
    [],
  );
  const setAccount = useCallback(
    (account: string | null) => setState((s) => ({ ...s, account, name: null })),
    [],
  );
  const setTarget = useCallback(
    (t: Target) =>
      setState((s) =>
        "name" in t
          ? { ...s, account: null, name: t.name }
          : { ...s, account: t.account, name: null },
      ),
    [],
  );
  const setNetworkName = useCallback(
    (n: Network, name: string) => setState({ network: n, account: null, name }),
    [],
  );
  return {
    network,
    account: state.account,
    name: state.name,
    setNetwork,
    setAccount,
    setTarget,
    setNetworkName,
  };
}

function Page({ config }: { config: WebConfig }) {
  const { network, account, name, setNetwork, setAccount, setTarget, setNetworkName } =
    usePageState(config);
  const books = useOwnBooks(config, network);
  const attestations = useAttestations(config, network);
  const net = config.networks[network];
  if (!net) return null;
  const networks = (Object.keys(config.networks) as Network[]).sort();

  return (
    <>
      <TopBar network={network} />
      <Header network={network} networks={networks} onNetwork={setNetwork} />
      <main>
        <section className="relative">
          <Flutes />
          <div className="relative mx-auto grid max-w-[1240px] gap-14 px-6 [&>*]:min-w-0 pt-12 pb-16 sm:px-8 lg:grid-cols-[1.1fr_1fr] lg:pt-14">
            <div>
              <Kicker>A statement of account for AI agents</Kicker>
              <h1 className="mt-6 type-display text-[3.1rem] leading-[1.06] sm:text-[4rem]">
                Half of x402 volume is agents paying themselves.{" "}
                <span className="marker">Kashf finds the other half.</span>
              </h1>
              <p className="mt-7 max-w-xl text-[1.05rem] leading-relaxed text-muted">
                Kashf keeps an AI agent's books on Hedera and shows which revenue came from someone
                else.
              </p>
              <CheckForm
                current={name ?? account}
                onCheck={(t) => {
                  // The demo entity lists its accounts on testnet: show it there.
                  if ("name" in t && t.name === config.ens?.demoName && config.networks.testnet) {
                    setNetworkName("testnet", t.name);
                  } else setTarget(t);
                }}
                attestations={attestations.data}
                demoName={config.ens?.demoName ?? null}
                ensOn={config.ens !== null}
              />
            </div>
            <BooksCard query={books} net={net} />
          </div>
        </section>
        <OwnBooksSection query={books} net={net} />
        <CheckSection
          config={config}
          net={net}
          account={account}
          name={name}
          onCheck={setAccount}
          onNetwork={setNetworkName}
        />
        <StudySection />
        <VerifySection net={net} />
      </main>
      <Footer config={config} net={net} />
    </>
  );
}

function MissingConfig({ problems }: { problems: string[] }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-24">
      <h1 className="type-display text-5xl">Kashf</h1>
      <p className="mt-6 text-muted">This build is missing its public settings:</p>
      <ul className="mt-4 space-y-1 font-mono text-sm text-muted">
        {problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </main>
  );
}
