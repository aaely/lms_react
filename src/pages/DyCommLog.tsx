import { useEffect, useState } from "react"
import { useAtom } from "jotai"
import { initialDyCommLog, dyCommLogForm, user, type DyCommLogForm, type DyCommLog, dyCommLog, type LMSRecord } from "../signals/signals"
//import { parse } from 'date-fns'
import {
    Autocomplete,
    Box,
    Button,
    Divider,
    Grid,
    Paper,
    TextField,
    Typography,
    MenuItem
} from "@mui/material";
import { api, logout as handleLogout } from "../utils/api";
import useFirstSupplier from "../utils/useFirstSupplier";
import { lmsLabel } from "../utils/lmsLabel";
import useBlackoutApproval, { BlackoutApproval } from "../utils/useBlackoutApproval";
import useRouteSpacing from "../utils/useRouteSpacing";
import RouteSpacingWarning from "../components/RouteSpacingWarning";
import { dockCapacity } from "../signals/dockCapacity";
import { blackoutMessage, partHourBlackedOut, routeBlackouts, routeKey, wholeHourBlackedOut } from "../signals/routeBlackouts";
import usePermissions from "../utils/usePermissions";
import useLogFeed from "../utils/useLogFeed";
import { DeleteEntryButton, LogFilterBar } from "../components/LogFilters";
import {
    atTime, CAN_DELETE_ROLES, distinctRequestors, EMPTY_LOG_FILTERS, matchesLogFilters, serverReason,
} from "../utils/logFilters";
import { validateLogForm, type RequiredField } from "../utils/logFormIssues";

const DY_REQUIRED: RequiredField<DyCommLogForm>[] = [
    ['loadNum', 'Load Number'],
    ['route', 'Route'],
    ['scac', 'SCAC'],
    ['dock', 'Dock'],
    ['location', 'Location'],
    ['trailer', 'Trailer'],
    ['supplier', 'First Supplier'],
    ['deliveryDate', 'New Date'],
    ['deliveryTime', 'New Time'],
]

// An entry is keyed by load #, dock and trailer (what the server merges on)
type DyCommKey = Pick<DyCommLog, 'loadNum' | 'dock' | 'trailer'>
const sameEntry = (a: DyCommKey, b: DyCommKey) =>
    a.loadNum === b.loadNum && a.dock === b.dock && a.trailer === b.trailer

const SectionLabel =({ children }: { children: React.ReactNode }) => (
    <Typography variant="subtitle1" fontWeight={600} sx={{ mt: 2, mb: 1.5 }}>
        {children}
    </Typography>
);

const Field = (props: any) => <TextField variant="outlined" fullWidth {...props} />;

const docks = ['A', 'BE', 'BN', 'BW', 'F', 'E', 'F1', 'P', 'D', 'U', 'V']

const DyLog = () => {
    const [{ grid: dockGrid }] = useAtom(dockCapacity)
    const [blackouts] = useAtom(routeBlackouts)
    const [submitError, setSubmitError] = useState('')
    const [touched, setTouched] = useState(false)
    const [u] = useAtom(user)
    const [form, setForm] = useAtom(dyCommLogForm)
    const [view, setView] = useState(0)
    const [entries, setEntries] = useState<DyCommLog[]>([])
    const [filters, setFilters] = useState(EMPTY_LOG_FILTERS)
    const { role } = usePermissions()
    const canDelete = CAN_DELETE_ROLES.has(role)
    const [edited, setEdited] = useAtom(dyCommLog)
    const [dockCount, setDockCount] = useState<number | null>(null)
    const [shiftCount, setShiftCount] = useState<number | null>(null)
    const [hourly, setHourly] = useState<{ hour: string; count: number }[]>([])
    const [lmsSuggestions, setLmsSuggestions] = useState<LMSRecord[]>([])
    const [routeLmsSuggestions, setRouteLmsSuggestions] = useState<LMSRecord[]>([])
    const firstSupplier = useFirstSupplier(supplier =>
        setForm((prev: DyCommLogForm) => ({ ...prev, supplier })))

    const handleChange = ({target: { id, value}}: any) => {
        switch (id) {
            default: {
                let val = value
                if (id === 'dock' || id === 'route') {
                    val = value.toUpperCase()
                }
                setForm((prev: DyCommLogForm) => ({ ...prev, [id]: val }));
                break;
            }
        }
    }

    const handleSelectChange =
            (id: string) => (e: React.ChangeEvent<HTMLInputElement>) => {
                switch (id) {
                    case 'dock': {
                        if (e.target.value === 'Expedite') {
                            setForm((prev: DyCommLogForm) => {
                                return {
                                    ...prev,
                                    [id]: e.target.value,
                                }
                            })
                            break;
                        } else {
                            setForm((prev: DyCommLogForm) => {
                                return {
                                    ...prev,
                                    [id]: e.target.value,
                                }
                            })
                            break;
                        }
                    }
                    default: {
                        handleChange({ target: { id, value: e.target.value } } as any)
                        break;
                    }
                }
    
            }

    const loadEntries = () =>
        api.get<DyCommLog[]>('/api/get_dy')
            .then(res => setEntries(res.data))
            .catch(error => console.log(error))

    useEffect(() => { loadEntries() }, [view])

    // Other users' saves, deletes and archives, live (the io topic's dycomm_* messages)
    useLogFeed<DyCommLog, DyCommKey>('dycomm', {
        onUpdate: entry => setEntries(prev =>
            prev.some(e => sameEntry(e, entry))
                ? prev.map(e => sameEntry(e, entry) ? entry : e)
                : [...prev, entry]),
        onRemove: key => setEntries(prev => prev.filter(e => !sameEntry(e, key))),
        onRefresh: loadEntries,
    })

    useEffect(() => {
        const { dock, deliveryDate, deliveryTime } = form
        if (!dock || !deliveryDate || !deliveryTime) return
        const hour = deliveryTime.slice(0, 2)
        ;(async () => {
            try {
                const res = await api.get('/api/dock_count', { params: { date: deliveryDate, hour, dock } })
                const match = res.data.hourly.find((h: { hour: string; count: number }) => h.hour === hour)
                setDockCount(match?.count ?? 0)
                setShiftCount(res.data.shift_total)
                setHourly(res.data.hourly)
            } catch (error) {
                console.log(error)
            }
        })()
    }, [form.dock, form.deliveryDate, form.deliveryTime])

    useEffect(() => {
        if (!form.loadNum || form.loadNum.length < 2) {
            setLmsSuggestions([])
            return
        }
        const timeout = setTimeout(async () => {
            try {
                const res = await api.get('/api/get_lms_by_load', { params: { load_no: form.loadNum } })
                setLmsSuggestions(res.data)
            } catch (error) {
                console.log(error)
            }
        }, 300)
        return () => clearTimeout(timeout)
    }, [form.loadNum])

    // Loads on routes starting with what's typed in Route
    useEffect(() => {
        if (!form.route || form.route.length < 2) {
            setRouteLmsSuggestions([])
            return
        }
        const timeout = setTimeout(async () => {
            try {
                const res = await api.get('/api/get_lms_route_suggestions', { params: { route: form.route } })
                setRouteLmsSuggestions(res.data)
            } catch (error) {
                console.log(error)
            }
        }, 300)
        return () => clearTimeout(timeout)
    }, [form.route])

    const handleSelectLms = (record: LMSRecord) => {
        console.log(record.schedule_arrival_time?.slice(0, 10) ?? '')
        setForm((prev: DyCommLogForm) => ({
            ...prev,
            supplier: '',
            loadNum: record.load_no,
            route: record.route_id,
            scac: record.scac,
            trailer: record.trailer,
            dock: record.dock,
            deliveryDate: record.schedule_arrival_time?.slice(0, 10) ?? '',
            deliveryTime: record.schedule_arrival_time?.slice(11, 16) ?? '',
        }))
        setLmsSuggestions([])
        setRouteLmsSuggestions([])
        firstSupplier.lookup(record.route_id)
    }

    useEffect(() => {
        if (!edited.deliveryDate) return
        setForm({
            ...edited,
            deliveryDate: edited.deliveryDate.slice(0, 10)
        })
    }, [edited])

    const handleReset = () => {
        setTouched(false)
        setSubmitError('')
        setForm(initialDyCommLog)
    };

    const handleDelete = async (entry: DyCommLog) => {
        if (!window.confirm(`Delete the DY communication entry for load ${entry.loadNum} (route ${entry.route}, dock ${entry.dock})? This can't be undone.`)) return
        try {
            await api.delete('/api/delete_dycomm', {
                data: { loadNum: entry.loadNum, dock: entry.dock, trailer: entry.trailer },
            })
            setEntries(prev => prev.filter(e => !sameEntry(e, entry)))
        } catch (error) {
            console.log(error)
            alert(serverReason(error, 'The entry was not deleted'))
        }
    }

    const handleEdit = (entry: DyCommLog) => {
        setTouched(false)
        setEdited({ ...entry })
        setView(prev => prev === 0 ? 1 : 0)
    }

    const handleSubmit = async () => {
            setSubmitError('')
            // A submit with gaps turns the field indicators on instead of saving
            if (validation.issues.length > 0) {
                setTouched(true)
                return
            }
            try {
                let entry = {...form, createdBy: u.email, ...blackout.details}
                console.log(entry)
                await api.post('/api/upload_dycomm', [entry])
                blackout.reset()
                setTouched(false)
                setView(prev => prev === 0 ? 1 : 0)
            } catch (error: any) {
                console.log(error)
                // The server's own reason, e.g. a blacked-out hour set since this page loaded
                setSubmitError(typeof error?.response?.data === 'string' && error.response.data
                    ? error.response.data : 'The entry was not saved')
            }
    };

    // The hour this delivery lands in if the route is blacked out then, else null,
    // and whether approval to deliver in it anyway was acknowledged
    const blackout = useBlackoutApproval(form.route, form.deliveryTime)
    const blackedOut = blackout.slot

    // Other deliveries on this route under 2 hours from this one (a warning only)
    const routeNearby = useRouteSpacing(form.route, form.deliveryDate, form.deliveryTime, form.dock, form.loadNum)

    const validation = validateLogForm(form, DY_REQUIRED, docks, blackout.clear, touched)

    const renderForm = () => {
        return (
            <>
                <Paper elevation={2} sx={{ p: 3, maxWidth: 900, mx: "auto", borderRadius: 2 }}>
                    {/* ── Header ── */}
                    <Typography onClick={() => setView(prev => prev === 0 ? 1 : 0)} variant="h6" fontWeight={700} gutterBottom>
                        DY Communication Log
                    </Typography>
                    <Divider sx={{ mb: 3 }} />
    
                    <Box component="form" noValidate autoComplete="off">
                        {/* ── Load & Route ── */}
                        <SectionLabel>Load &amp; Route</SectionLabel>
                        <Grid container spacing={2} mb={3}>
                            <Grid size={{ xs: 12, sm: 4 }}>
                                <Autocomplete
                                    freeSolo
                                    options={lmsSuggestions}
                                    getOptionLabel={(option) => typeof option === 'string' ? option : lmsLabel(option)}
                                    filterOptions={(options) => options}
                                    inputValue={form?.loadNum ?? ""}
                                    onInputChange={(_, value, reason) => {
                                        // A pick fires 'reset' with the option's label; handleSelectLms sets the load number
                                        if (reason !== 'reset') setForm((prev: DyCommLogForm) => ({ ...prev, loadNum: value }))
                                    }}
                                    onChange={(_, value) => {
                                        if (value && typeof value !== 'string') {
                                            handleSelectLms(value)
                                        }
                                    }}
                                    renderOption={(props, option) => (
                                        <li {...props} key={typeof option === 'string' ? option : option.load_no}>
                                            {typeof option === 'string' ? option : lmsLabel(option)}
                                        </li>
                                    )}
                                    renderInput={(params) => (
                                        <TextField {...params} id="loadNum" label="Load Number" variant="outlined" fullWidth {...validation.field('loadNum')} />
                                    )}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 4 }}>
                                <Autocomplete
                                    freeSolo
                                    options={routeLmsSuggestions}
                                    getOptionLabel={(option) => typeof option === 'string' ? option : option.route_id}
                                    filterOptions={(options) => options}
                                    inputValue={form?.route ?? ""}
                                    onInputChange={(_, value, reason) => {
                                        // Uppercased as typed, as the plain Route field did
                                        if (reason !== 'reset') setForm((prev: DyCommLogForm) => ({ ...prev, route: value.toUpperCase() }))
                                    }}
                                    onChange={(_, value) => {
                                        if (value && typeof value !== 'string') {
                                            handleSelectLms(value)
                                        }
                                    }}
                                    renderOption={(props, option) => (
                                        <li {...props} key={typeof option === 'string' ? option : option.load_no}>
                                            {typeof option === 'string' ? option : (
                                                <span>
                                                    {lmsLabel(option)}
                                                    {/* A prefix can match several routes, so name the one each load is on */}
                                                    <span style={{ color: '#888', marginLeft: 8 }}>{option.route_id}</span>
                                                </span>
                                            )}
                                        </li>
                                    )}
                                    renderInput={(params) => (
                                        <TextField {...params} id="route" label="Route" variant="outlined" fullWidth {...validation.field('route')} />
                                    )}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 4 }}>
                                <Field
                                    id="scac"
                                    label="SCAC"
                                    value={form?.scac ?? ""}
                                    onChange={handleChange}
                                    {...validation.field('scac')}
                                />
                            </Grid>
                        </Grid>
    
                        {/* ── Dock ── */}
                        <SectionLabel>Dock</SectionLabel>
                        <Grid container spacing={2} mb={3}>
                            <Grid size={{ xs: 12, sm: 6 }}>                         
                                <Field
                                id="dock"
                                label="Dock"
                                select
                                value={form?.dock ?? ""}
                                onChange={handleSelectChange("dock")}
                                {...validation.field('dock')}
                                >
                                {docks.map((dock) => (
                                    <MenuItem key={dock} value={dock}>
                                    {dock}
                                    </MenuItem>
                                ))}
                                </Field>
                            </Grid>
                            {dockCount !== null && (
                                <Grid size={{ xs: 12, sm: 6 }} display="flex" alignItems="center">
                                    <Typography variant="body1">
                                        Dock count for this hour: <strong>{dockCount}</strong>
                                        <br />
                                        Dock count for this shift: <strong>{shiftCount}</strong>
                                    </Typography>
                                </Grid>
                            )}
                        </Grid>
                        <SectionLabel>At DY/DY ETA</SectionLabel>
                        <Grid container spacing={2} mb={3}>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <Field
                                    id="location"
                                    label="Location"
                                    value={form?.location ?? ""}
                                    onChange={handleChange}
                                    {...validation.field('location')}
                                />
                            </Grid>
                        </Grid>
    
                        {/* ── Trailers & Supplier ── */}
                        <SectionLabel>Trailers &amp; Supplier</SectionLabel>
                        <Grid container spacing={2} mb={3}>
                            <Grid size={{ xs: 12, sm: 4 }}>
                                <Field
                                    id="trailer"
                                    label="Trailer"
                                    value={form?.trailer ?? ""}
                                    onChange={handleChange}
                                    {...validation.field('trailer')}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 4 }}>
                                <Field
                                    id="supplier"
                                    label="First Supplier"
                                    value={form?.supplier ?? ""}
                                    onChange={handleChange}
                                    {...validation.field('supplier', firstSupplier.note(form?.supplier))}
                                />
                            </Grid>
                        </Grid>
    
                        {/* ── New Schedule ── */}
                        <SectionLabel>Schedule Time</SectionLabel>
                        <Grid container spacing={2} mb={3}>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <Field
                                    id="deliveryDate"
                                    label="New Date"
                                    type="date"
                                    value={form?.deliveryDate ?? ""}
                                    onChange={handleChange}
                                    InputLabelProps={{ shrink: true }}
                                    {...validation.field('deliveryDate')}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <Field
                                    id="deliveryTime"
                                    label="New Time"
                                    type="time"
                                    value={form?.deliveryTime ?? ""}
                                    onChange={handleChange}
                                    InputLabelProps={{ shrink: true }}
                                    {...validation.field('deliveryTime', blackedOut !== null ? blackoutMessage(form.route, blackedOut) : undefined)}
                                    // Red for an unapproved blacked-out hour as well as a blank one
                                    error={validation.missing('deliveryTime') || !blackout.clear}
                                />
                            </Grid>
                            {blackedOut !== null && (
                                <Grid size={{ xs: 12 }}>
                                    <BlackoutApproval approval={blackout} />
                                </Grid>
                            )}
                            {routeNearby.length > 0 && (
                                <Grid size={{ xs: 12 }}>
                                    <RouteSpacingWarning route={form.route} nearby={routeNearby} />
                                </Grid>
                            )}
                            {hourly.length > 0 && form.dock && (() => {
                                const dockMap = dockGrid.get(form.dock)
                                const routeOff = blackouts.get(routeKey(form.route))
                                const available = hourly.filter(h => {
                                    const hour = parseInt(h.hour, 10)
                                    const capacity = dockMap?.get(hour)
                                    return capacity !== undefined && h.count < capacity && !wholeHourBlackedOut(routeOff, hour)
                                })
                                return available.length > 0 ? (
                                    <Grid size={{ xs: 12 }}>
                                        <Typography variant="body2" color="text.secondary">
                                            Available hours: {available.map(h => `${h.hour}:00 (${h.count})${partHourBlackedOut(routeOff, parseInt(h.hour, 10)) ? ' – part blacked out' : ''}`).join(', ')}
                                        </Typography>
                                    </Grid>
                                ) : null
                            })()}
                        </Grid>

                        {/* ── Actions ── */}
                        <Divider sx={{ mb: 2 }} />
                        <Box display="flex" justifyContent="flex-end" gap={2}>
                            <a href="/" className="btn btn-info mb-3">Home</a>
                            <Button variant="outlined" color="error" onClick={handleLogout}>
                                Logout
                            </Button>
                            <Button variant="outlined" color="inherit" onClick={handleReset}>
                                Reset
                            </Button>
                            {/* Always clickable: a submit with gaps flags them rather than doing nothing */}
                            <Button variant="contained" onClick={handleSubmit}>
                                Submit
                            </Button>
                        </Box>
                        {touched && validation.issues.length > 0 && (
                            <Typography color="error" sx={{ mt: 1, textAlign: 'right' }}>
                                Missing: {validation.issues.join(', ')}
                            </Typography>
                        )}
                        {submitError && (
                            <Typography color="error" sx={{ mt: 1, textAlign: 'right' }}>{submitError}</Typography>
                        )}
                    </Box>
                </Paper>
            </>
        )
    }

    const renderLog = () => {
        const requestors = distinctRequestors(entries.map(e => e.createdBy))
        const shown = entries.filter(e => matchesLogFilters({
            requestor: e.createdBy, dock: e.dock, route: e.route, loadNum: e.loadNum,
            trailers: [e.trailer], at: atTime(e.deliveryDate, e.deliveryTime),
        }, filters))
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
                    <h1 onClick={() => setView(prev => prev === 0 ? 1 : 0)}>
                        DY Communication Log Entries
                    </h1>
                    <LogFilterBar filters={filters} setFilters={setFilters} requestors={requestors} docks={docks}
                        timeLabel="Delivery" shown={shown.length} total={entries.length} />
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                            <tr>
                                {[
                                    '#', 'Load #', 'Route', 'Scac', 'Trailer', 'Dock',
                                    'Location', 'Delivery Date', 'Delivery Time', 'First Supplier', 'Part',
                                    'PDT', 'Requestor', 'Blackout Approved'
                                ].map((header, i) => (
                                    <th key={i} style={{
                                        position: 'sticky',
                                        top: 0,
                                        backgroundColor: '#f5f5f5',
                                        color: '#333',
                                        padding: '12px',
                                        borderBottom: '2px solid #333',
                                        borderTop: '1px solid #ddd',
                                        whiteSpace: 'nowrap',
                                        zIndex: 10,
                                        boxShadow: 'inset 0 -1px 0 #ddd',
                                        textAlign: 'center',
                                        fontWeight: '600'
                                    }}>
                                        {header}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((entry: DyCommLog, index: number) => {
                                return (
                                    <tr style={{
                                        backgroundColor: index % 2 !== 0 ? '#cdd0d3' : 'white',
                                        textAlign: 'center'
                                    }}
                                        key={index}
                                    >
                                        <td>
                                            {index + 1}
                                        </td>
                                        <td>
                                            {entry.loadNum}
                                        </td>
                                        <td>
                                            {entry.route}
                                        </td>
                                        <td>
                                            {entry.scac}
                                        </td>
                                        <td>
                                            {entry.trailer}
                                        </td>
                                        <td>
                                            {entry.dock}
                                        </td>
                                        <td>
                                            {entry.location}
                                        </td>
                                        <td>
                                            {entry.deliveryDate.slice(0, 10)}
                                        </td>
                                        <td>
                                            {entry.deliveryTime}
                                        </td>
                                        <td>
                                            {entry.supplier}
                                        </td>
                                        <td>
                                            {entry.part}
                                        </td>
                                        <td>
                                            {entry.pdt}
                                        </td>
                                        <td>
                                            {entry.updatedBy}
                                        </td>
                                        <td>
                                            {entry.blackoutApproved ? (entry.blackoutApprover ? `${entry.blackoutApprover}: ${entry.blackoutReason}` : 'Yes') : ''}
                                        </td>
                                        <td>
                                            <a onClick={() => handleEdit(entry)} className="btn btn-info mt-3" style={{ marginLeft: 'auto', marginRight: 'auto' }}>
                                                Edit
                                            </a>
                                        </td>
                                        {canDelete && (
                                            <td>
                                                <DeleteEntryButton loadNum={entry.loadNum} onClick={() => handleDelete(entry)} />
                                            </td>
                                        )}
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            </>
        )
    }

    return (
        <>
            {view === 0 ? renderForm() : renderLog()}
        </>
    )

}

export default DyLog