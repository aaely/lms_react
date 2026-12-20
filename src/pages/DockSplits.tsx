import { useAtom } from "jotai";
import { useEffect, useRef, useState } from "react";
import { parse } from 'date-fns';
import { getCardColor } from "../utils/helpers";
import {
    allTrls as atrls,
    editedTrl as e,
    tab as t,
    splitByDock,
    editMode as ed,
    activeDock as ad,
    type TrailerRecord,
    rescheduled,
    routeDuns,
    lowestDoh as ldoh,
    scheduleRange,
} from "../signals/signals";
import { rangeDateShift, shiftOf } from "../utils/dateShift";
import { dockCapacity } from "../signals/dockCapacity";
import { api } from "../utils/api";
import useInitParts from "../utils/useInitParts";
import EditTrailer from "./EditTrailer";
import AddTrailer from "./AddTrailer";
import { downloadDockAuditSheet } from "../utils/dockAuditSheet";
//import { createDockAuditSheet } from "../utils/dockAuditGoogleSheet";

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

const DockSplits = () => {
    const [{ grid: dockGrid, shift: shiftDockCapacity }] = useAtom(dockCapacity);
    const [split] = useAtom(splitByDock);
    const [range] = useAtom(scheduleRange);
    // A Range Override sets the shift being built; otherwise go by the clock
    const rangeShift = rangeDateShift(range);
    const buildShift = rangeShift ? shiftOf(rangeShift) : currentShift();
    const [activeDock, setActiveDock] = useAtom(ad);
    const [allTrls, setAllTrls] = useAtom(atrls)
    const [, setEditedTrl] = useAtom(e)
    const [editMode, setEditMode] = useAtom(ed)
    const [screen, setScreen] = useState('')
    const [, setTab] = useAtom(t)
    const [, setRsch] = useAtom(rescheduled)
    const [rduns] = useAtom(routeDuns)
    const [doh] = useAtom(ldoh)
    const lastEnrichedRef = useRef<TrailerRecord[] | null>(null)
    // route prefix -> trailer of a live trailer on that route still set to deliver ('' = none)
    const [delivering, setDelivering] = useState<Record<string, string>>({})
    // only the cell under the cursor swaps the load number for the trailer
    const [hoveredUuid, setHoveredUuid] = useState<string | null>(null)
    const inFlightRef = useRef<Set<string>>(new Set())

    useInitParts()

    const checkRouteDelivering = async (routeId: string) => {
        const route = routeId.slice(0, 6)
        if (!route || route in delivering || inFlightRef.current.has(route)) return
        inFlightRef.current.add(route)
        try {
            const res = await api.get('/api/get_route_delivering', { params: { route } })
            setDelivering(prev => ({ ...prev, [route]: res.data.trailer ?? '' }))
        } catch (error) {
            console.error('Failed to check route delivering:', error)
        } finally {
            inFlightRef.current.delete(route)
        }
    }

    useEffect(() => {
        if (allTrls === lastEnrichedRef.current) return
        if (rduns.size === 0) return
        const lowestDohMap = new Map(Object.entries(doh))
        const enriched = allTrls.map((trailer: TrailerRecord) => {
            const partList: string[] = rduns.get(trailer.routeId.slice(0, 6)) || []
            let lowestDoh: number | null = null
            if (partList.length > 0) {
                const dohValues = partList
                    .map(part => lowestDohMap.get(part))
                    .filter((d): d is number => d !== undefined && d !== null && !isNaN(d))
                if (dohValues.length > 0) lowestDoh = Math.min(...dohValues)
            }
            return { ...trailer, lowestDoh: lowestDoh !== null ? String(lowestDoh) : '' }
        })
        lastEnrichedRef.current = enriched
        setAllTrls(enriched)
    }, [allTrls, rduns, doh])

    const handleRemove = (trl: any, action: number) => {
        const newList = allTrls.filter((t: TrailerRecord) => t.uuid !== trl.uuid)

        if (action === 1) {
            setRsch(prev => [...prev, trl]);
            setAllTrls(newList);
            return;
        }

        setAllTrls(newList);
    }
    const handleEdit = (trl: any) => {
        setEditedTrl(trl);
        setEditMode(!editMode);
    }

    /*useEffect(() => {
        (async () => {
            try {
                const carryovers = await trailerApi.getCarryOvers()
                const updated = carryovers.trailers.map(a => {
                    return {...a, origin: 'carryover'}
                })
                setAllTrls(updated)
            } catch (error) {
                console.log(error)
            }
        })()
    }, [])*/

    const getBackground = (trl: TrailerRecord, index: number) => {
        if (trl.origin === 'carryover') {
            return 'yellow'
        }
        return index % 2 !== 0 ? '#e9ecef' : 'white'
    }

    const getDockCount = (trls: TrailerRecord[]) => {
        let count = 0
        trls.map(trl => {
            if (trl.origin !== 'carryover' && trl.routeId.toLowerCase() !== 'io drop') {
                count++
            }
        })
        return count
    }

    const setDockY = (trl: TrailerRecord) => {
        setAllTrls(prev => prev.map(t =>
            t.uuid === trl.uuid
                ? { ...t, dockCode: 'Y' }
                : t
        ));
    }

    const renderSplits = () => {
        return (
            <div style={{
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                width: '100%'
            }}>
                <h1 style={{ textAlign: 'center', marginTop: '5%' }}>Shift Schedule Builder</h1>
                <div style={{ padding: '20px' }}>
                    {/* Dock Tabs */}
                    <div style={{
                        display: 'flex',
                        position: 'relative',
                        borderBottom: '1px solid #ddd',
                        marginBottom: '20px',
                        flexWrap: 'wrap',
                        width: '100%'
                    }}>
                        {Object.keys(split).map(dockCode => (
                            <button
                                key={dockCode}
                                onClick={() => setActiveDock(dockCode)}
                                style={{
                                    padding: '10px 20px',
                                    border: 'none',
                                    backgroundColor: `${getCardColor(dockCode, activeDock, buildShift, getDockCount(split[dockCode]), shiftDockCapacity)}`,
                                    color: activeDock === dockCode ? 'white' : '#333',
                                    cursor: 'pointer',
                                    marginRight: '5px',
                                    borderRadius: '4px 4px 0 0'
                                }}
                            >
                                {dockCode} ({getDockCount(split[dockCode])}) / {shiftDockCapacity.get(buildShift)?.[dockCode]}
                            </button>
                        ))}
                    </div>
                    {/* Active Dock Content */}
                    {activeDock && split[activeDock] && (
                        <div style={{ overflowX: 'auto', width: '100%' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                <thead>
                                    <tr>
                                        {[
                                            '#', 'Date/Shift', 'Hour', 'Load #', 'DOH', 'Dock Code',
                                            'Origin', 'Aca Type', 'Status', 'Route Id', 'Scac', 
                                            'Trailer1', 'Trailer2', '1st Supplier', 'Dock Stop Sequence',
                                            'Schedule Start Date', 'Adjusted Start Time',
                                            'Comments'
                                        ].map((header, i) => (
                                            <th key={i} style={{
                                                position: 'sticky',
                                                top: 0,
                                                backgroundColor: '#f5f5f5',  // Light gray background
                                                color: '#333',
                                                padding: '12px',
                                                borderBottom: '2px solid #333',
                                                borderTop: '1px solid #ddd',
                                                whiteSpace: 'nowrap',
                                                zIndex: 10,
                                                boxShadow: 'inset 0 -1px 0 #ddd',  // Clean bottom border
                                                textAlign: 'left',
                                                fontWeight: '600'
                                            }}>
                                                {header}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {split[activeDock].sort((a: any, b: any) => {
                                        const dateA = parse(a.scheduleStartDate + ' ' + a.adjustedStartTime, 'yyyy-MM-dd HH:mm', new Date());
                                        const dateB = parse(b.scheduleStartDate + ' ' + b.adjustedStartTime, 'yyyy-MM-dd HH:mm', new Date());
                                        return dateA.getTime() - dateB.getTime();
                                    }).map((trl, index) => {
                                        const hourlyCount = (trailer: any) => {
                                            let count = 0
                                            split[activeDock].forEach((t: any) => {
                                                if (t.hour === trailer.hour && t.routeId.toLowerCase() !== 'io drop') {
                                                    count++
                                                }
                                            })
                                            const capacity = dockGrid?.get(activeDock)?.get(parseInt(trailer.hour));
                                            if (capacity && count > capacity) {
                                                return 'yellow';
                                            }
                                            return 'inherit'
                                        }
                                        // Load numbers come out of the XLSX import as numbers but as
                                        // strings when typed in EditTrailer, so compare them parsed.
                                        const loadCount = (trailer: any) => {
                                            const load = parseInt(trailer.lmsAccent)
                                            const route = parseInt(trailer.routeId)
                                            let count = 0
                                            split[activeDock].forEach((t: any) => {
                                                const tLoad = parseInt(t.lmsAccent)
                                                if (tLoad === load || tLoad === route || parseInt(t.routeId) === load) {
                                                    count++
                                                }
                                            })
                                            if (count > 1) {
                                                return 'pink'
                                            }
                                            return 'inherit'
                                        }
                                        const routeCount = (trailer: any) => {
                                            let count = 0
                                            split[activeDock].forEach((t: TrailerRecord) => {
                                                if (t.routeId.slice(0, 6) === trailer.routeId.slice(0, 6)) {
                                                    count++
                                                }
                                            })
                                            if (count > 1) {
                                                return 'orange'
                                            }
                                            return 'inherit'
                                        }
                                        const countHour = (hour: string) => {
                                            let count = 0
                                            split[activeDock].forEach((t: TrailerRecord) => {
                                                if (parseInt(t.hour as any) == parseInt(hour) && t.origin !== 'carryover' && t.routeId.toLowerCase() !== 'io drop') {
                                                    count++
                                                }
                                            })
                                            return count
                                        }
                                        const hourColor = (hour: string) => {
                                            if (hour === '5' || hour === '13' || hour === '21') {
                                                return 'red'
                                            }
                                            return 'inherit'
                                        }
                                        const trailerCount = (trailer: TrailerRecord) => {
                                            let count = 0
                                            split[activeDock].forEach((t: any) => {
                                                if (t.trailer1 === trailer.trailer1) {
                                                    count++
                                                }
                                            })
                                            if (count > 1) {
                                                return 'limegreen'
                                            }
                                            return 'inherit'
                                        }
                                        return (
                                            <tr key={index} style={{
                                                borderBottom: '1px solid #eee', position: 'sticky',
                                                backgroundColor: getBackground(trl, index)
                                            }}>
                                                <td>{index + 1}</td>
                                                <td>{trl.dateShift}</td>
                                                <td style={{ backgroundColor: hourlyCount(trl) }}>{trl.hour} | {countHour(trl.hour)} Max: {dockGrid?.get(activeDock)?.get(parseInt(trl.hour))}</td>
                                                <td
                                                    onMouseEnter={() => {
                                                        setHoveredUuid(trl.uuid)
                                                        checkRouteDelivering(trl.routeId)
                                                    }}
                                                    onMouseLeave={() => setHoveredUuid(null)}
                                                    style={{ backgroundColor: loadCount(trl) }}
                                                >
                                                    {hoveredUuid === trl.uuid
                                                        ? delivering[trl.routeId.slice(0, 6)] || trl.lmsAccent
                                                        : trl.lmsAccent}
                                                </td>
                                                <td>{trl.lowestDoh}</td>
                                                <td>{trl.dockCode}</td>
                                                <td>{trl.origin}</td>
                                                <td>{trl.acaType}</td>
                                                <td>{trl.status}</td>
                                                <td style={{ backgroundColor: routeCount(trl) }}>{trl.routeId}</td>
                                                <td>{trl.scac}</td>
                                                <td style={{ backgroundColor: trailerCount(trl) }}>{trl.trailer1}</td>
                                                <td>{trl.trailer2}</td>
                                                <td>{trl.firstSupplier}</td>
                                                <td>{trl.dockStopSequence}</td>
                                                <td>{trl.scheduleStartDate}</td>
                                                <td style={{ backgroundColor: hourColor(trl.hour) }}>{trl.adjustedStartTime}</td>
                                                <td>{trl.loadComments}</td>
                                                {trl.origin !== 'carryover' &&
                                                    <td>
                                                        <a onClick={() => handleEdit(trl)} className="btn btn-primary mt-3">
                                                            Edit
                                                        </a>
                                                    </td>}
                                                {trl.origin !== 'carryover' &&
                                                    <td>
                                                        <a onClick={() => handleRemove(trl, 0)} className="btn btn-danger mt-3">
                                                            Remove
                                                        </a>
                                                        <a onClick={() => handleRemove(trl, 1)} className="btn btn-warning mt-3">
                                                            Reschedule
                                                        </a>
                                                        <a onClick={() => setDockY(trl)} className="btn btn-warning mt-3">
                                                            DropYard
                                                        </a>
                                                    </td>}
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 12 }}>
                    {/* Every dock's trailers, not just the open tab */}
                    <a
                        onClick={() => downloadDockAuditSheet(allTrls).catch(error => console.error('Dock Audit Sheet download failed:', error))}
                        className="btn btn-success mt-3"
                    >
                        Download Dock Audit Sheet
                    </a>
                    {/*
                        <a
                            onClick={() => createDockAuditSheet(allTrls).catch(error => console.error('Dock Audit Sheet download failed:', error))}
                            className="btn btn-success mt-3"
                        >
                            Download Dock Audit Sheet - Google Sheets
                        </a>
                    */}
                    <a onClick={() => setTab(prevTab => prevTab + 1)} className="btn btn-secondary mt-3">
                        Next
                    </a>
                </div>
                <div className='float-button' onClick={() => setScreen('add')}>
                    +
                </div>
            </div>
        )
    }

    return (
        <>
            {editMode
                ? <EditTrailer />
                : screen === 'add'
                    ? <AddTrailer onBack={() => setScreen('')} />
                    : renderSplits()
            }
        </>
    )
}

export default DockSplits