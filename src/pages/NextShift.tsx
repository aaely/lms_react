import { useEffect, useMemo, useState } from 'react'
import { type TrailerRecord, 
         liveTrailers,
         filteredTrailers,
         boardDock } from '../signals/signals'
import { useAtom } from 'jotai'
import { api } from '../utils/api'
import { isDetention, getBackground, formatDetentionTime, filterTrailersByDock, isPlantDockView, setAside, yellowCard, possiblyLate, POSSIBLY_LATE_CELL } from '../utils/helpers'
import useWsTopic from '../utils/useWsTopic'
import { NEXT_SHIFT } from '../utils/wsTopics'
import { boardDateShift, clockDateShift, followingDateShift, shiftOf, stagedDateShift } from '../utils/dateShift'
import LiveAddOn from './LiveAddOn'
import useRouteLowestDoh from '../utils/useRouteLowestDoh'
import usePermissions, { Allowed } from '../utils/usePermissions'
import NotesCell from '../components/NotesCell'
import { saveTrailer } from '../utils/saveTrailer'
import '../App.css'


const LiveSheet = () => {
    const [trailers, setTrailers] = useAtom<TrailerRecord[]>(liveTrailers)
    // DOH column: the route's lowest DOH now, not the value saved when the schedule was built
    const routeDoh = useRouteLowestDoh()
    const [filtered, setFiltered] = useAtom<TrailerRecord[]>(filteredTrailers)
    // Shared with useWS, which keeps the shown list to it on a shift roll or add-on
    const [currentDock, setCurrentDock] = useAtom(boardDock)
    const [screen, setScreen] = useState(0)
    // Dock and security users get a trimmed sheet; see usePermissions
    const { can, why, fullSheet: full } = usePermissions()

    // Every trailer edit goes through saveTrailer, diffed against the row as this
    // sheet shows it so only the fields the edit touches are sent.
    const save = (updated: TrailerRecord) =>
        saveTrailer(updated, filtered.find(t => t.uuid === updated.uuid) ?? trailers.find(t => t.uuid === updated.uuid))

    // Staged add-ons are pushed to this board only, so take that feed while open.
    useWsTopic(NEXT_SHIFT)

    const filterByDock = (dock: string) => {
        setFiltered(filterTrailersByDock(trailers, dock))
        setCurrentDock(dock || 'All')
    }

    useEffect(() => {
        (async () => {
            try {
                const trls = await api.get('/api/get_staged_trailers')
                trls.data.sort((a: TrailerRecord, b: TrailerRecord) => {
                    const dateA = new Date(`${a.scheduleStartDate} ${a.adjustedStartTime}`).getTime();
                    const dateB = new Date(`${b.scheduleStartDate} ${b.adjustedStartTime}`).getTime();
                    
                    if (dateA !== dateB) {
                        return dateA - dateB;
                    }
                    
                    const [hoursA, minsA] = a.adjustedStartTime.split(':').map(Number);
                    const [hoursB, minsB] = b.adjustedStartTime.split(':').map(Number);
                    
                    if (hoursA !== hoursB) {
                        return hoursA - hoursB;
                    }
                    
                    if (minsA !== minsB) {
                        return minsA - minsB;
                    }
                    
                    return (a.routeId || '').localeCompare(b.routeId || '');
                });
                setTrailers(trls.data)
                // Opening the board shows every dock, as before
                setFiltered(trls.data)
                setCurrentDock('All')
            } catch (error) {
                console.log(error)
            }
        })()
    },[])

    // The live sheet's dateShift, i.e. the shift in progress. This board also lists
    // live trailers that arrived but aren't finished, still stamped with it, so it's
    // needed to tell them from the staged rows. Re-read when the add-on form opens.
    // undefined = not known (still loading, or the request failed); null = the live
    // sheet is empty.
    const [liveStamp, setLiveStamp] = useState<string | null | undefined>(undefined)
    useEffect(() => {
        let stale = false
        api.get('/api/get_live_trailers')
            .then(res => { if (!stale) setLiveStamp(boardDateShift(res.data)) })
            .catch(error => { console.log(error); if (!stale) setLiveStamp(undefined) })
        return () => { stale = true }
    }, [screen])

    // The dateShift being staged: what the staged rows are filed under, else the
    // shift after the live one. Taken from the stamps rather than start times, which
    // name the wrong shift when hours are overridden outside the regular windows.
    // Null when it can't be told — nothing staged and an empty live sheet, or the
    // live sheet's stamp isn't known so staged rows can't be told from live ones.
    const stagedStamp = useMemo(
        () => liveStamp === undefined ? null : stagedDateShift(trailers, liveStamp),
        [trailers, liveStamp],
    )
    // Best guess for when it can't: shown in the header, and offered on the add-on
    // form for the user to confirm.
    const stampGuess = useMemo(
        () => stagedDateShift(trailers, liveStamp ?? null) ?? followingDateShift(clockDateShift()),
        [trailers, liveStamp],
    )
    const shift = shiftOf(stagedStamp ?? stampGuess)

    const getBgc = (trl: TrailerRecord, index: number) => {
        const aca = trl.acaType.toLowerCase()
        if (trl.statusOX === 'P') return 'orange'
        // Only an in-shift add stands out here. A next-shift add is a planned row
        // on this board, so it keeps the normal striping.
        if (trl.gateArrivalTime !== '' && trl.actualEndTime === '') return 'yellow'
        if (aca.includes('add') && aca.includes('in-shift')) return 'fuchsia'
        if (trl.gateArrivalTime.length > 0) return 'yellow'
        return index % 2 === 0 ? '#cac8c8' : '#fff'
    }

    // Keep both lists in step — filterByDock rebuilds from `trailers`, so a
    // check-in only written to `filtered` is lost the moment a dock is picked.
    const applySaved = (saved: TrailerRecord) => {
        const swap = (prev: TrailerRecord[]) => prev.map((t: TrailerRecord) => t.uuid === saved.uuid ? saved : t)
        setTrailers(swap)
        setFiltered(swap)
    }

    // A comment box's save. A refusal is alerted by saveTrailer and rethrown,
    // so the box keeps the text with a red border.
    const saveComment = async (trl: TrailerRecord, field: 'loadComments' | 'ryderComments' | 'gmComments' | 'dockComments', text: string) => {
        const res = await save({ ...trl, [field]: text })
        applySaved(res.data as TrailerRecord)
    }

    // Same highlights as the Live Sheet: orange calls for a Ryder comment on a
    // late or rescheduled trailer with none yet, and marks a yellow-carded load.
    const ryderOrange = (trl: TrailerRecord) =>
        trl.statusOX === 'L' || (setAside(trl.statusOX) && !trl.ryderComments) ? 'orange' : undefined
    const loadOrange = (trl: TrailerRecord) => yellowCard(trl.statusOX) ? 'orange' : undefined

    const arrived = async (field: string, trailer: TrailerRecord, payload: string) => {
        const now = (payload?.length === 0 || payload === undefined) ? new Date(Date.now()).toLocaleTimeString() : ''
        const date = (payload?.length === 0 || payload === undefined) ? new Date(Date.now()).toLocaleDateString('en-CA') : ''
        switch (field) {
            case 'gate': {
                try {
                    let a = new Date(Date.now()).getTime()
                    let b = new Date(`${trailer.scheduleStartDate} ${trailer.adjustedStartTime}`).getTime()
                    let c = b + (1000 * 60 * 15)
                    let d = b - (1000 * 60 * 15)
                    let updatedTrailer = { ...trailer, gateArrivalTime: now, gateArrivalDate: date, statusOX: payload.length > 0 ? '' : a < d ? 'E' : a > c ? 'L' : 'O' }
                    const gateRes = await save(updatedTrailer)
                    applySaved(gateRes.data as TrailerRecord)
                    break;
                } catch (error) { console.log(error); break; }
            }
            case 'door': {
                try {
                    let updatedTrailer = payload?.length > 0 ? { ...trailer, doorArrivalTime: '', door: '' } : { ...trailer, doorArrivalTime: now, doorArrivalDate: date }
                    const doorRes = await save(updatedTrailer)
                    applySaved(doorRes.data as TrailerRecord)
                    break;
                } catch (error) { console.log(error); break; }
            }
            case 'start': {
                try {
                    let updatedTrailer = payload.length > 0 ? { ...trailer, actualStartTime: '' } : { ...trailer, actualStartTime: now, actualStartDate: date }
                    const startRes = await save(updatedTrailer)
                    applySaved(startRes.data as TrailerRecord)
                    break;
                } catch (error) { console.log(error); break; }
            }
            case 'end': {
                try {
                    let updatedTrailer = { ...trailer, actualEndTime: now, actualEndDate: date }
                    const endRes = await save(updatedTrailer)
                    applySaved(endRes.data as TrailerRecord)
                    break;
                } catch (error) { console.log(error); break; }
            }
            default: break;
        }
    }

    const showLiveSheet = () => {

        return (
            <>
                <div style={{
                    display: 'flex',
                    flexDirection: 'column',
                    height: '100vh',
                    width: '100%',
                    overflow: 'auto'
                }}>
                    <a><h1 style={{ textAlign: 'center', marginTop: '1%' }}>Next Shift</h1></a>
                    <h3 style={{ textAlign: 'center', marginTop: '1%' }}>{shift} Shift</h3>
                    <div style={{
                    display: 'flex',
                    flexDirection: 'row',
                    width: '90%',
                    justifyContent: 'space-around',
                    alignItems: 'center',
                    marginLeft: 'auto',
                    marginRight: 'auto'
                    }}>
                        <a onClick={() => filterByDock('V')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                            VAA
                        </a>
                        <a onClick={() => filterByDock('U')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                            Universal
                        </a>
                        <a onClick={() => filterByDock('plant')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                            Plant
                        </a>
                        <a onClick={() => filterByDock('')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                            All
                        </a>
                        <a onClick={() => filterByDock('Y')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                            Dropyard
                        </a>
                        <a href="/live" className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                            Live Sheet
                        </a>
                    </div>
                    {
                        isPlantDockView(currentDock) &&
                        <div style={{
                        display: 'flex',
                        flexDirection: 'row',
                        width: '90%',
                        justifyContent: 'space-around',
                        alignItems: 'center',
                        marginLeft: 'auto',
                        marginRight: 'auto'
                        }}>
                            <a onClick={() => filterByDock('A')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                A
                            </a>
                            <a onClick={() => filterByDock('BE')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                BE
                            </a>
                            <a onClick={() => filterByDock('BN')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                BN
                            </a>
                            <a onClick={() => filterByDock('BW')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                BW
                            </a>
                            <a onClick={() => filterByDock('D')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                D
                            </a>
                            <a onClick={() => filterByDock('E')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                E
                            </a>
                            <a onClick={() => filterByDock('F')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                F
                            </a>
                            <a onClick={() => filterByDock('F1')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                F1
                            </a>
                            <a onClick={() => filterByDock('P')} className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                P
                            </a>
                        </div>
                    }
                    <div style={{ padding: '20px', flex: 1, overflow: 'hidden' }}>
                        <div style={{ overflow: 'auto', height: '100%', position: 'relative' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'auto' }}>
                                <thead>
                                    <tr style={{
                                    position: 'sticky',
                                    top: 0,
                                    zIndex: 20,
                                    background: 'white',
                                    width: '100%',
                                    }}>
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>#</th>}
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Date/Shift</th>}
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Hour</th>}
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Load #</th>
                                        { (currentDock === '' || currentDock.toLowerCase() === 'all' || currentDock.toLowerCase() === 'plant') &&
                                            <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Dock</th>
                                        }
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Aca Type</th>}
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Status</th>}
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Route Id</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Scac</th>
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>DOH</th>}
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Trailer1</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Trailer2</th>
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Door</th>}
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>1st Supplier</th>
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Dock Stop Sequence</th>}
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Plan Start Date</th>}
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Plan Start Time</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Gate Arrival Time</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Dock Start Time</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Dock End Time</th>
                                        {full && <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Status 0X</th>}
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Load Comments</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Ryder Comments</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Security Comments</th>
                                        <th style={{ padding: '12px', borderBottom: '2px solid #333', whiteSpace: 'nowrap' }}>Dock Comments</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {
                                        filtered?.map((trl: TrailerRecord, index: number) => {
                                            return (
                                                <tr key={index} style={{
                                                    borderBottom: '1px solid #eee', position: 'sticky',
                                                    backgroundColor: getBgc(trl, index)
                                                    }}
                                                >
                                                    {full && <td style={{border: '1px solid #eee'}}>{index + 1}</td>}
                                                    {full && <td style={{border: '1px solid #eee'}}>{trl.dateShift}</td>}
                                                    {full && <td style={{border: '1px solid #eee'}}>{trl.hour}</td>}
                                                    <td style={{border: '1px solid #eee'}}>{trl.lmsAccent}</td>
                                                    {
                                                        (currentDock === '' || currentDock.toLowerCase() === 'all' || currentDock.toLowerCase() === 'plant') && (
                                                            <td style={{border: '1px solid #eee'}}>{trl.dockCode}</td>
                                                        )
                                                    }
                                                    {full && <td style={{border: '1px solid #eee'}}>{trl.acaType}</td>}
                                                    {full && <td style={{border: '1px solid #eee'}}>{trl.status}</td>}
                                                    <td style={{border: '1px solid #eee'}}>{trl.routeId}</td>
                                                    <td style={{border: '1px solid #eee'}}>{trl.scac}</td>
                                                    {full && <td style={{border: '1px solid #eee'}}>{routeDoh.ready ? routeDoh.display(trl.routeId) : trl.lowestDoh}</td>}
                                                    <td style={{border: '1px solid #eee'}}>{trl.trailer1}</td>
                                                    <td style={{border: '1px solid #eee'}}>{trl.trailer2}</td>
                                                    {full && <td style={{border: '1px solid #eee'}}>{trl.door}</td>}
                                                    <td style={{border: '1px solid #eee'}}>{trl.firstSupplier}</td>
                                                    {full && (
                                                    <td style={{border: '1px solid #eee'}}>{
                                                        isDetention(trl)[0] ?
                                                            formatDetentionTime(isDetention(trl)[1])
                                                            :
                                                            trl.dockStopSequence
                                                        }</td>
                                                    )}
                                                    {full && <td style={{border: '1px solid #eee'}}>{trl.scheduleStartDate}</td>}
                                                    <td style={{border: '1px solid #eee', ...(possiblyLate(trl) ? POSSIBLY_LATE_CELL : {})}}>{trl.adjustedStartTime}</td>
                                                    <td style={{border: '1px solid #eee'}}>
                                                        {trl.gateArrivalTime.length === 0 ?
                                                            <Allowed action="gate"><a className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }} onClick={() => arrived('gate', trl, trl.gateArrivalTime)}>
                                                                Arrived
                                                            </a></Allowed>
                                                            :
                                                            <Allowed action="gate" dim={false}><a style={{ marginLeft: 'auto', marginRight: 'auto' }} onClick={() => arrived('gate', trl, trl.gateArrivalTime)}>
                                                                {trl.gateArrivalTime}
                                                            </a></Allowed>
                                                        }
                                                    </td>
                                                    <td style={{border: '1px solid #eee'}}>
                                                        {trl.actualStartTime.length > 0 ?
                                                            <Allowed action="unload" dim={false}><a style={{ marginLeft: 'auto', marginRight: 'auto' }} onClick={() => arrived('start', trl, trl.actualStartTime)}>
                                                                {trl.actualStartTime}
                                                            </a></Allowed>
                                                            :
                                                            <Allowed action="unload"><a className='btn btn-secondary mt-3' style={{ marginLeft: 'auto', marginRight: 'auto' }} onClick={() => arrived('start', trl, trl.actualStartTime)}>
                                                                Unload
                                                            </a></Allowed>
                                                        }
                                                    </td>
                                                    <td style={{border: '1px solid #eee'}}>
                                                        {trl.actualEndTime.length > 0 ?
                                                            <Allowed action="unload" dim={false}><a style={{ marginLeft: 'auto', marginRight: 'auto' }} onClick={() => arrived('end', trl, trl.actualEndTime)}>
                                                                {trl.actualEndTime}
                                                            </a></Allowed>
                                                            :
                                                            <Allowed action="unload"><a className="btn btn-secondary mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }} onClick={() => arrived('end', trl, trl.actualEndTime)}>
                                                                Empty
                                                            </a></Allowed>
                                                        }
                                                    </td>
                                                    {full && (
                                                    <td style={{border: '1px solid #eee', backgroundColor: getBackground(trl.statusOX)}}>
                                                        <select 
                                                            id="statusOX" 
                                                            value={trl.statusOX || ''} 
                                                        >
                                                            <option value="">Select</option>
                                                            <option value="O">O - On Time</option>
                                                            <option value="L">L - Late</option>
                                                            <option value="N">N - No Show</option>
                                                            <option value="E">E - Early</option>
                                                            <option value="P">P - Pending Late</option>
                                                            <option value="C">C - Carry Over</option>
                                                            <option value="R">R - Reschedule</option>
                                                            <option value="Y">Y - Yellow Card</option>
                                                            <option value="D">D - Already Delivered</option>
                                                        </select>
                                                    </td>
                                                    )}
                                                    {/* Comment boxes are keyed by trailer: rows are keyed by
                                                        index, so a re-sort mustn't hand one trailer's draft to another */}
                                                    <td style={{ backgroundColor: loadOrange(trl) }}>
                                                        <NotesCell
                                                            key={trl.uuid}
                                                            background={loadOrange(trl)}
                                                            value={trl.loadComments ?? ''}
                                                            onSave={text => saveComment(trl, 'loadComments', text)}
                                                            readOnly={!can('loadComments')}
                                                            readOnlyTitle={why('loadComments')}
                                                        />
                                                    </td>
                                                    <td style={{ backgroundColor: ryderOrange(trl) }}>
                                                        <NotesCell
                                                            key={trl.uuid}
                                                            background={ryderOrange(trl)}
                                                            value={trl.ryderComments ?? ''}
                                                            onSave={text => saveComment(trl, 'ryderComments', text)}
                                                            readOnly={!can('ryderComments')}
                                                            readOnlyTitle={why('ryderComments')}
                                                        />
                                                    </td>
                                                    <td>
                                                        <NotesCell
                                                            key={trl.uuid}
                                                            value={trl.gmComments ?? ''}
                                                            onSave={text => saveComment(trl, 'gmComments', text)}
                                                            readOnly={!can('gmComments')}
                                                            readOnlyTitle={why('gmComments')}
                                                        />
                                                    </td>
                                                    <td>
                                                        <NotesCell
                                                            key={trl.uuid}
                                                            value={trl.dockComments ?? ''}
                                                            onSave={text => saveComment(trl, 'dockComments', text)}
                                                            readOnly={!can('dockComments')}
                                                            readOnlyTitle={why('dockComments')}
                                                        />
                                                    </td>
                                                    {full && (
                                                    <td>
                                                        {trl.statusOX === 'P' ?
                                                            <a className="btn btn-warning mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                                                Confirm Late
                                                            </a>
                                                            :
                                                            <></>
                                                        }
                                                    </td>
                                                    )}
                                                    {full && (
                                                    <td>
                                                        {trl.statusOX === 'P' ?
                                                            <a className="btn btn-info mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                                                Not Late
                                                            </a>
                                                            :
                                                            <></>
                                                        }
                                                    </td>
                                                    )}
                                                </tr>
                                            )
                                        })
                                    }
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
                <div
                    className='float-button'
                    onClick={() => { if (can('addOn')) setScreen(1) }}
                    title={can('addOn') ? undefined : why('addOn')}
                    style={can('addOn') ? undefined : { opacity: 0.4, cursor: 'not-allowed' }}
                >
                    +
                </div>
            </>
        )
    }

    return (
        <>
            {screen === 1
                ? <LiveAddOn
                      title="Next Shift Add On"
                      endpoint="/api/push_staged_add_on"
                      acaType="AddOn Next-Shift"
                      dateShift={stagedStamp}
                      dateShiftGuess={stampGuess}
                      onBack={() => setScreen(0)}
                  />
                : showLiveSheet()}
        </>
    )
}

export default LiveSheet