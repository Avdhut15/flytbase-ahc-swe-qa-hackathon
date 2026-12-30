import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CockpitPage } from './pages/CockpitPage';
import { IncidentPage } from './pages/IncidentPage';
import { IncidentsLobbyPage } from './pages/IncidentsLobbyPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/incidents" replace />} />
        <Route path="/incidents" element={<IncidentsLobbyPage />} />
        <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        <Route path="/cockpit" element={<CockpitPage />} />
        <Route path="*" element={<Navigate to="/incidents" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
