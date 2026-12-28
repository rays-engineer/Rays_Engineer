import { useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import AppLayout from './components/AppLayout'
import { useGameStore } from './lib/gameStore'
import AnalysisPage from './pages/AnalysisPage'
import CareerPage from './pages/CareerPage'
import GamePickerPage from './pages/GamePickerPage'
import RecordingPage from './pages/RecordingPage'
import ResultPage from './pages/ResultPage'
import SessionDetailPage from './pages/SessionDetailPage'
import SessionsPage from './pages/SessionsPage'
import SettingsPage from './pages/SettingsPage'

export default function App() {
    const phase = useGameStore(s => s.phase)
    const init = useGameStore(s => s.init)
    useEffect(() => { void init() }, [init])

    if (phase === 'loading') return null
    if (phase === 'pick') return <GamePickerPage />
    return (
        <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes>
                <Route path="/" element={<AppLayout />}>
                    <Route index element={<Navigate to="/sessions" replace />} />
                    <Route path="sessions" element={<SessionsPage />} />
                    <Route path="sessions/:id" element={<SessionDetailPage />} />
                    <Route path="career" element={<CareerPage />} />
                    <Route path="career/results/:id" element={<ResultPage />} />
                    <Route path="analysis" element={<AnalysisPage />} />
                    <Route path="recording" element={<RecordingPage />} />
                    <Route path="settings" element={<SettingsPage />} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
        </HashRouter>
    )
}
