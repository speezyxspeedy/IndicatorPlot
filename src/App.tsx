import { useEffect } from 'react';
import { Layout } from './components/Layout.tsx';
import { AgentStudio } from './pages/AgentStudio.tsx';
import { CommandCenter } from './pages/CommandCenter.tsx';
import { PaperTrading } from './pages/PaperTrading.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { StrategyLab } from './pages/StrategyLab.tsx';
import { TechnicalAnalysis } from './pages/TechnicalAnalysis.tsx';
import { useAppStore } from './store/useAppStore.ts';

export default function App() {
  const activePage = useAppStore((s) => s.activePage);
  const bootstrap = useAppStore((s) => s.bootstrap);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const renderPage = () => {
    switch (activePage) {
      case 'command-center':
        return <CommandCenter />;
      case 'agent-studio':
        return <AgentStudio />;
      case 'technical-analysis':
        return <TechnicalAnalysis />;
      case 'paper-trading':
        return <PaperTrading />;
      case 'strategy-lab':
        return <StrategyLab />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <CommandCenter />;
    }
  };

  return <Layout>{renderPage()}</Layout>;
}
