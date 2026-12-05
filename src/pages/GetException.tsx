import { useAtom } from "jotai"
import { allTrls,
         type ExceptionLog,
         type TrailerRecord,
         tab as t,
         f1Routes,
         isHoliday,
         scheduleRange
        } from "../signals/signals"
import { api } from "../utils/api";
import useInitParts from "../utils/useInitParts";
import { v4 } from 'uuid';
import { rangeDateShift } from '../utils/dateShift'

const localDateString = (): string => {
    const d = new Date(Date.now())
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const currentShift = () => {
    const t = new Date()
    const h = t.getHours()
    if (h >= 23 || h < 7) {
        return '1st'
    }
    if (h >= 7 && h < 15) {
        return '2nd'
    } 
    return '3rd'
}

const getShiftDateRange = (shift: string, isHoliday: boolean): { start: Date, end: Date } => {
    const today = new Date()
    const y = today.getFullYear()
    const m = today.getMonth()
    const d = today.getDate()

    const isSunday = today.getDay() === 0 || isHoliday

    switch (shift) {
        case '1st':
            return {
                start: new Date(y, m, d, 6, 0),
                end:   new Date(y, m, d, 13, 59)
            }
        case '2nd':
            return {
                start: new Date(y, m, d, 14, 0),
                end:   new Date(y, m, d, 21, 59)
            }
        case '3rd':
            return {
                start: new Date(y, m, d, isSunday ? 20 : 22, 0),
                end:   new Date(y, m, d + 1, 5, 59)
            }
        default:
            return {
                start: new Date(y, m, d, 0, 0),
                end:   new Date(y, m, d, 23, 59)
            }
    }
}

const inShiftRange = (dateStr: string, timeStr: string, shift: string, isHoliday: boolean): boolean => {
    const dt = new Date(`${dateStr}T${timeStr}`)
    const { start, end } = getShiftDateRange(shift, isHoliday)
    return dt >= start && dt <= end
}

const GetException = () => {
    const [all, setAll] = useAtom(allTrls)
    const [, setT] = useAtom(t)
    const [h] = useAtom(isHoliday)
    const [range] = useAtom(scheduleRange)

    useInitParts()

    const getExceptions = async () => {
        try {
                const res = await api.get('/api/get_exceptions')
                const e: TrailerRecord[] = res.data.map((entry: ExceptionLog) => ({
                    uuid:              v4(),
                    editRef:          '',
                    dateShift:         rangeDateShift(range) ?? `${localDateString()}-${currentShift()}`,
                    hour:              parseInt(entry.newTime?.slice(0, 2) ?? '0'),
                    lmsAccent:         entry.loadNum,
                    dockCode:          entry.dock.toUpperCase().trim(),
                    acaType:           entry.type,
                    status:            entry.status,
                    routeId:           entry.route,
                    scac:              entry.scac,
                    trailer1:          entry.trailer1,
                    trailer2:          entry.trailer2,
                    firstSupplier:     entry.supplier,
                    dockStopSequence:  entry.dockSequence,
                    planStartDate:     entry.originalDate,
                    planStartTime:     entry.originalTime,
                    scheduleStartDate: entry.newDate,
                    adjustedStartTime: entry.newTime,
                    scheduleEndDate:   entry.newEndDate,
                    scheduleEndTime:   entry.newEndTime,
                    gateArrivalTime:   '',
                    actualStartTime:   '',
                    actualEndTime:     '',
                    statusOX:          '',
                    loadComments:      entry.comment,
                    ryderComments:     '',
                    gmComments:        '',

                    dockComments:      '',
                    gateArrivalDate:   '',
                    doorArrivalDate:   '',
                    actualStartDate:   '',
                    actualEndDate:     '',
                    stat:              '',
                    lowestDoh:         '',
                    door:              ''
                }))
                let filtered = e.filter(a => {
                    if (range) {
                        const dt = new Date(`${a.scheduleStartDate}T${a.adjustedStartTime}`)
                        return dt >= new Date(`${range.startDate}T${range.startTime}`) && dt <= new Date(`${range.endDate}T${range.endTime}`)
                    }
                    return inShiftRange(a.scheduleStartDate, a.adjustedStartTime, currentShift(), h)
                })
                    .map(a => ({
                        ...a,
                        origin: 'Exception'
                    }))
                
                const start = [...all, ...filtered]
    
                const filteredData = start.filter((trl: any) => {
                        return !trl.status.toLowerCase().includes('cancel') &&
                            !trl.dockCode.toLowerCase().includes('i')
                    });

                    // Step 1: F1 transformations
                const f1Trailers = filteredData.filter((trl: any) => f1Routes.some((route: string) =>
                    trl.routeId?.toLowerCase().includes(route.toLowerCase())
                ))
                    .map((trl: any) => ({
                        ...trl,
                        dockCode: trl.dockCode?.toLowerCase() === 'y' ? trl.dockCode : 'F1'
                    }));

                let workingData = filteredData.map((trl: any) => {
                    const f1Trailer = f1Trailers.find((ft: any) => ft.uuid === trl.uuid);
                    return f1Trailer || trl;
                });

                // Step 2: RUNNING transformations
                const running = workingData.filter((trl: any) => trl.acaType?.toLowerCase().includes('run'))
                    .map((trl: any) => ({
                        ...trl,
                        acaType: trl.acaType?.toLowerCase() === 'run' ? trl.acaType : 'EXPEDITE'
                    }));

                workingData = workingData.map((trl: any) => {
                    const f1Trailer = running.find((ft: any) => ft.uuid === trl.uuid);
                    return f1Trailer || trl;
                });

                const ut = workingData.filter((trl: any) => (
                    (trl.dockCode?.toLowerCase().includes('d') || trl.dockCode?.toLowerCase().includes('n')) && 
                    ((trl.routeId?.toLowerCase().includes('l') || trl.routeId?.toLowerCase().includes('v')))))
                    .map((trl: any) => ({
                        ...trl,
                        dockCode: trl.routeId?.toLowerCase().includes('l') ? 'U' : 'V'
                    }));

                workingData = workingData.map((trl: any) => {
                    const f1Trailer = ut.find((ft: any) => ft.uuid === trl.uuid);
                    return f1Trailer || trl;
                });

                // Step 3: VAA to V
                const vaaTrailers = workingData.filter((trl: any) => trl.dockCode?.toLowerCase().includes('vaa'))
                    .map((trl: any) => ({ ...trl, dockCode: 'V' }));

                workingData = workingData.map((trl: any) => {
                    const updated = vaaTrailers.find((vt: any) => vt.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 4: f1 to F1
                const f1 = workingData.filter((trl: any) => trl.dockCode?.toLowerCase().includes('f1'))
                    .map((trl: any) => ({ ...trl, dockCode: 'F1' }));

                    workingData = workingData.map((trl: any) => {
                    const updated = f1.find((vt: any) => vt.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 5: f to F
                const f = workingData.filter((trl: any) => trl.dockCode?.includes('f'))
                    .map((trl: any) => ({ ...trl, dockCode: 'F' }));

                workingData = workingData.map((trl: any) => {
                    const updated = f.find((vt: any) => vt.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 6: W to first dock stop
                const wTrailers = workingData.filter((trl: any) => trl.dockCode?.toLowerCase().includes('w') && trl.dockCode?.toLowerCase() !== 'bw')
                    .map((trl: any) => ({
                        ...trl,
                        dockCode: trl.dockStopSequence?.[0] || trl.dockCode
                    }));

                workingData = workingData.map((trl: any) => {
                    const updated = wTrailers.find((wt: any) => wt.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 7: BE2 to BE
                const be2Trailers = workingData.filter((trl: any) => trl.dockCode?.toLowerCase().includes('be2'))
                    .map((trl: any) => ({ ...trl, dockCode: 'BE' }));

                workingData = workingData.map((trl: any) => {
                    const updated = be2Trailers.find((bt: any) => bt.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 8: B to BE
                const bTrailers = workingData.filter((trl: any) => trl.dockCode?.toLowerCase() === 'b')
                    .map((trl: any) => ({ ...trl, dockCode: 'BE' }));

                workingData = workingData.map((trl: any) => {
                    const updated = bTrailers.find((bt: any) => bt.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 9: BB to BE
                const bbTrailers = workingData.filter((trl: any) => trl.dockCode?.toLowerCase().includes('bb'))
                    .map((trl: any) => ({ ...trl, dockCode: 'BE' }));

                workingData = workingData.map((trl: any) => {
                    const updated = bbTrailers.find((bt: any) => bt.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 10: Convert ARM600, ARM300, and ARM000B to BW
                const armTrailers = workingData.filter((trl: any) => ['arm600', 'arm300', 'arm000b', 'arm099'].some(arm => trl.routeId?.toLowerCase().includes(arm)))
                    .map((trl: any) => ({ ...trl, dockCode: 'BW' }));

                workingData = workingData.map((trl: any) => {
                    const updated = armTrailers.find((at: any) => at.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 11: ARM115A to BE
                const arm115aTrailers = workingData.filter((trl: any) => trl.routeId?.toLowerCase().includes('arm115a'))
                    .map((trl: any) => ({ ...trl, dockCode: 'BE' }));

                workingData = workingData.map((trl: any) => {
                    const updated = arm115aTrailers.find((at: any) => at.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 12: ARM665 to F
                const batteryTrailers = workingData.filter((trl: any) => trl.routeId?.toLowerCase().includes('arm665'))
                    .map((trl: any) => ({ ...trl, dockCode: 'F' }));

                workingData = workingData.map((trl: any) => {
                    const updated = batteryTrailers.find((at: any) => at.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 13: ARM665 to F
                const lgsiTrailers = workingData.filter((trl: any) => trl.routeId?.toLowerCase().includes('ars'))
                    .map((trl: any) => ({ ...trl, scac: 'LGSI' }));

                workingData = workingData.map((trl: any) => {
                    const updated = lgsiTrailers.find((at: any) => at.uuid === trl.uuid);
                    return updated || trl;
                });

                // Step 14: Chem Trailers to D dock
                const chemTrailers = workingData.filter((trl: any) => trl.routeId?.toLowerCase().includes('ar30'))
                    .map((trl: any) => ({ ...trl, dockCode: 'D' }));

                workingData = workingData.map((trl: any) => {
                    const updated = chemTrailers.find((at: any) => at.uuid === trl.uuid);
                    return updated || trl;
                });
                /*
                // Step 15: Drop the LMS / Ascent copy of a load the Exception Log (or any
                // other source) also has: same load # and dock, starting under an hour
                // apart. Two LMS / Ascent rows alone are both kept, so a load can't vanish.
                const pulled = (trl: any) => /^(lms|ascent)$/i.test((trl.origin ?? '').trim())
                const loadKey = (trl: any) => `${(trl.lmsAccent ?? '').trim().toUpperCase()}|${(trl.dockCode ?? '').trim().toUpperCase()}`
                const startMs = (trl: any) => new Date(`${trl.scheduleStartDate}T${trl.adjustedStartTime}`).getTime()
                const HOUR_MS = 60 * 60 * 1000

                const keepers = new Map<string, number[]>()
                for (const trl of workingData) {
                    if (pulled(trl) || !(trl.lmsAccent ?? '').trim()) continue
                    const at = startMs(trl)
                    if (isNaN(at)) continue
                    const key = loadKey(trl)
                    keepers.set(key, [...(keepers.get(key) ?? []), at])
                }

                workingData = workingData.filter((trl: any) => {
                    if (!pulled(trl) || !(trl.lmsAccent ?? '').trim()) return true
                    const at = startMs(trl)
                    return !(keepers.get(loadKey(trl)) ?? []).some(other => Math.abs(other - at) < HOUR_MS)
                });
                */

                setAll(workingData.filter((trl: any) => !(trl.dockCode === 'E' && trl.origin?.toLowerCase().includes('lms'))));
                setT(prev => prev + 1)
            } catch (error) {
                console.log(error)
            }
    }

    const renderLog = () => {
        return (
            <>
                <div style={{
                    display: 'flex',
                    width: '90vw',
                    height: '100%',
                    justifyContent: 'center',
                    alignItems: 'center',
                    flexDirection: 'column'
                }}>
                    <a onClick={() => getExceptions()} className="btn btn-danger mt-3">
                        Get Exception Entries
                    </a>
                </div>
            </>
        )
    }

    return (
        <>
            {renderLog()}
        </>
    )

}

export default GetException