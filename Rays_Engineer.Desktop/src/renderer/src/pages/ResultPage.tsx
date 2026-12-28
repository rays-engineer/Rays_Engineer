import type { SessionResult } from '@shared/results'
import { ArrowLeft } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import ResultPanel from '../components/results/ResultPanel'
import WatchInLmu from '../components/results/WatchInLmu'
import { formatDateTime } from '../lib/format'
import { callWorker } from '../lib/worker'

/** A result log without recorded telemetry (opened from Career). */
export default function ResultPage() {
    const id = Number(useParams().id)
    const [result, setResult] = useState<SessionResult | null | undefined>(undefined)
    useEffect(() => {
        callWorker('getResult', { resultId: id }).then(setResult).catch(() => setResult(null))
    }, [id])

    if (result === undefined) return null
    return (
        <div className="px-10 pt-7 pb-12 flex flex-col gap-6">
            <Link to="/career" className="inline-flex items-center gap-1.5 self-start text-[13px] text-fg-muted hover:text-fg">
                <ArrowLeft size={14} /> Career
            </Link>
            {!result ? <p className="text-sm text-fg-muted">Result not found.</p> : <>
                <header className="-mt-2 flex flex-col gap-2.5">
                    <h1 className="page-title text-[40px]">{result.trackEvent ?? result.fileName}</h1>
                    <p className="text-[13px] text-fg-2">{formatDateTime(result.startedAt)} · no telemetry recorded for this session</p>
                </header>
                <ResultPanel result={result} actions={<WatchInLmu result={result} />} />
            </>}
        </div>
    )
}
