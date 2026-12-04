import { useEffect, useState } from "react"
import { useAtom } from "jotai"
import { initialExceptionLog, exceptionLogForm, user, type ExceptionLogForm, type ExceptionLog, editedExceptionEntry, type LMSRecord } from "../signals/signals"
import { dockCapacity } from "../signals/dockCapacity"
import { blackoutMessage, partHourBlackedOut, routeBlackouts, routeKey, wholeHourBlackedOut } from "../signals/routeBlackouts"
import {
    Autocomplete,
    Box,
    Button,
    Checkbox,
    Divider,
    FormControlLabel,
    Grid,
    MenuItem,
    Paper,
    TextField,
    Typography,
} from "@mui/material";
import { api, logout as handleLogout } from "../utils/api";
import useFirstSupplier from "../utils/useFirstSupplier";
import { lmsLabel } from "../utils/lmsLabel";
import useBlackoutApproval, { BlackoutApproval } from "../utils/useBlackoutApproval";
import useRouteSpacing from "../utils/useRouteSpacing";
import RouteSpacingWarning from "../components/RouteSpacingWarning";
import usePermissions from "../utils/usePermissions";
import useLogFeed from "../utils/useLogFeed";
import { DeleteEntryButton, LogFilterBar } from "../components/LogFilters";
import {
    atTime, CAN_DELETE_ROLES, distinctRequestors, EMPTY_LOG_FILTERS, matchesLogFilters, serverReason,
} from "../utils/logFilters";
import { validateLogForm, type RequiredField } from "../utils/logFormIssues";

const EXCEPTION_REQUIRED: RequiredField<ExceptionLogForm>[] = [
    ['loadNum', 'Load Number'],
    ['route', 'Route'],
    ['scac', 'SCAC'],
    ['dock', 'Dock'],
    ['trailer1', 'Trailer 1'],
    ['supplier', 'First Supplier'],
    // Required here only: an IO trailer's entry (IOSchedule) can be booked for a day before its hour is set
    ['newDate', 'New Date'],
    ['newTime', 'New Time'],
]

const EXCEPTION_TYPES = ["IO Container", "IO Offload Drop", "IO Drop", "IO Direct", "Expedite", "Deviation"];
const STATUS_OPTIONS = ["Active", "Expedite"];
const docks = ['A', 'BE', 'BN', 'BW', 'F', 'E', 'F1', 'P', 'D', 'U', 'V']

// An entry is keyed by load #, dock and trailer (what the server merges on)
type ExceptionKey = Pick<ExceptionLog, 'loadNum' | 'dock' | 'trailer1'>
const sameEntry = (a: ExceptionKey, b: ExceptionKey) =>
    a.loadNum === b.loadNum && a.dock === b.dock && a.trailer1 === b.trailer1

const SectionLabel =({ children }: { children: React.ReactNode }) => (
    <Typography variant="subtitle1" fontWeight={600} sx={{ mt: 2, mb: 1.5 }}>
        {children}
    </Typography>
);

const Field = (props: any) => <TextField variant="outlined" fullWidth {...props} />;

const formatDate = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

const ExLog = () => {
    const [{ grid: dockGrid }] = useAtom(dockCapacity)
    const [blackouts] = useAtom(routeBlackouts)
    const [submitError, setSubmitError] = useState('')
    const [touched, setTouched] = useState(false)
    const [u] = useAtom(user)
    const [form, setForm] = useAtom(exceptionLogForm)
    const [edited, setEdited] = useAtom(editedExceptionEntry)
    const [entries, setEntries] = useState<ExceptionLog[]>([])
    const [filters, setFilters] = useState(EMPTY_LOG_FILTERS)
    const { role } = usePermissions()
    const canDelete = CAN_DELETE_ROLES.has(role)
    const [view, setView] = useState(0)
    const [dockCount, setDockCount] = useState<number | null>(null)
    const [shiftCount, setShiftCount] = useState<number | null>(null)
    const [hourly, setHourly] = useState<{ hour: string; count: number }[]>([])
    const [lmsSuggestions, setLmsSuggestions] = useState<LMSRecord[]>([])
    const [repowerLmsSuggestions, setRepowerLmsSuggestions] = useState<LMSRecord[]>([])
    const [routeLmsSuggestions, setRouteLmsSuggestions] = useState<LMSRecord[]>([])
    const firstSupplier = useFirstSupplier(supplier =>
        setForm((prev: ExceptionLogForm) => ({ ...prev, supplier })))

    const handleChange = ({ target: { id, value } }: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        switch (id) {
            case 'newDate': {
                setForm((prev: ExceptionLogForm) => {
                    return {
                        ...prev,
                        [id]: value,
                        newEndDate: value
                    }
                })
                break;
            }
            case "newTime": {
                const [hour, mins] = value.split(":");
                const overMidnight = parseInt(hour) >= 23;
                setForm((prev: ExceptionLogForm) => {
                    const [year, month, day] = prev.newEndDate.split("-").map(Number);
                    const prevDate = new Date(year, month - 1, day);
                    if (overMidnight) prevDate.setDate(prevDate.getDate() + 1);
                    const nextHour = String(parseInt(hour) + 1).padStart(2, '0');
                    return {
                        ...prev,
                        [id]: value,
                        newEndDate: overMidnight ? formatDate(prevDate) : prev.newEndDate,
                        newEndTime: overMidnight ? `00:${mins}` : `${nextHour}:${mins}`,
                        hour,
                    };
                });
                break;
            }
            case 'route': {
                setForm((prev: ExceptionLogForm) => ({ ...prev, [id]: value.toUpperCase() }));
                setForm((prev: ExceptionLogForm) => ({ ...prev, comment: value.toLowerCase().includes('y') ? 'One Way No Reload' : prev.comment.replace('One Way No Reload', '').trim() }));
                break;
            }
            case 'dock': {
                setForm((prev: ExceptionLogForm) => ({ ...prev, [id]: value.toUpperCase() }));
                break;
            }
            default: {
                setForm((prev: ExceptionLogForm) => ({ ...prev, [id]: value }));
                break;
            }
        }
    };

    const loadEntries = () =>
        api.get<ExceptionLog[]>('/api/get_exceptions')
            .then(res => setEntries(res.data))
            .catch(error => console.log(error))

    useEffect(() => { loadEntries() }, [view])

    // Other users' saves, deletes and archives, live (the io topic's exception_* messages)
    useLogFeed<ExceptionLog, ExceptionKey>('exception', {
        onUpdate: entry => setEntries(prev =>
            prev.some(e => sameEntry(e, entry))
                ? prev.map(e => sameEntry(e, entry) ? entry : e)
                : [...prev, entry]),
        onRemove: key => setEntries(prev => prev.filter(e => !sameEntry(e, key))),
        onRefresh: loadEntries,
    })

    useEffect(() => {
        setForm({
            ...edited,
            originalDate: formatDate(new Date(edited.originalDate + 'T00:00:00')),
            newDate: formatDate(new Date(edited.newDate + 'T00:00:00')),
            newEndDate: formatDate(new Date(edited.newEndDate + 'T00:00:00'))
        })
    }, [edited])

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

    useEffect(() => {
        if (!form.repowerLoadNum || form.repowerLoadNum.length < 2) {
            setRepowerLmsSuggestions([])
            return
        }
        const timeout = setTimeout(async () => {
            try {
                const res = await api.get('/api/get_lms_by_load', { params: { load_no: form.repowerLoadNum } })
                setRepowerLmsSuggestions(res.data)
            } catch (error) {
                console.log(error)
            }
        }, 300)
        return () => clearTimeout(timeout)
    }, [form.repowerLoadNum])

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
        setForm((prev: ExceptionLogForm) => ({
            ...prev,
            supplier:     '',
            loadNum:      record.load_no,
            route:        record.route_id,
            scac:         record.scac,
            trailer1:     record.trailer,
            trailer2:     record.trailer2,
            dock:         record.dock,
            dockSequence: record.dock_sequence,
            originalDate: record.schedule_arrival_time ? record.schedule_arrival_time.slice(0, 10) : '',
            originalTime: record.schedule_arrival_time ? record.schedule_arrival_time.slice(11, 16) : '',
            newDate:      record.schedule_arrival_time ? record.schedule_arrival_time.slice(0, 10) : '',
            newTime:      record.schedule_arrival_time ? record.schedule_arrival_time.slice(11, 16) : '',
            type:         'Deviation',
            status:       'Active',
            newEndDate:   (() => {
                if (!record.schedule_arrival_time) return '';
                const hour = parseInt(record.schedule_arrival_time.slice(11, 13));
                if (hour >= 23) {
                    const [y, m, d] = record.schedule_arrival_time.slice(0, 10).split('-').map(Number);
                    const next = new Date(y, m - 1, d);
                    next.setDate(next.getDate() + 1);
                    return formatDate(next);
                }
                return record.schedule_arrival_time.slice(0, 10);
            })(),
            newEndTime:   (() => {
                if (!record.schedule_arrival_time) return '';
                const hour = parseInt(record.schedule_arrival_time.slice(11, 13));
                const mins = record.schedule_arrival_time.slice(14, 16);
                return hour >= 23 ? `00:${mins}` : `${String(hour + 1).padStart(2, '0')}:${mins}`;
            })(),
            comment:      record.route_id.toLowerCase().includes('y') ? 'One Way No Reload' : prev.comment.replace('One Way No Reload', '').trim(),
        }))
        setLmsSuggestions([])
        setRouteLmsSuggestions([])
        firstSupplier.lookup(record.route_id)
    }

    useEffect(() => {
        const { dock, newDate, newTime } = form
        if (!dock || !newDate || !newTime) return
        const hour = newTime.slice(0, 2)
        ;(async () => {
            try {
                const res = await api.get('/api/dock_count', { params: { date: newDate, hour, dock } })
                const match = res.data.hourly.find((h: { hour: string; count: number }) => h.hour === hour)
                setDockCount(match?.count ?? 0)
                setShiftCount(res.data.shift_total)
                setHourly(res.data.hourly)
            } catch (error) {
                console.log(error)
            }
        })()
    }, [form.dock, form.newDate, form.newTime])

    // Other deliveries on this route under 2 hours from the new time (a warning only)
    const routeNearby = useRouteSpacing(form.route, form.newDate, form.newTime, form.dock, form.loadNum,
        form.isRepower ? form.repowerLoadNum : undefined)

    const handleSelectChange =
        (id: string) => (e: React.ChangeEvent<HTMLInputElement>) => {
            switch (id) {
                case 'type': {
                    if (e.target.value === 'Expedite') {
                        setForm((prev: ExceptionLogForm) => {
                            return {
                                ...prev,
                                [id]: e.target.value,
                                status:  'Expedite',
                            }
                        })
                        break;
                    } else {
                        setForm((prev: ExceptionLogForm) => {
                            return {
                                ...prev,
                                [id]: e.target.value,
                                status: 'Active'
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
    /*const handleSubmit = async () => {
        try {
            const updated = {...form, requestor: u.email}
            await withTokenRefresh((token) => 
                trailerApi.pushException(token, [updated])
            )
            setView(prev => prev === 0 ? 1 : 0)
        } catch (error) {
            console.log(error)
        }
    };*/

    // The hour this delivery lands in if the route is blacked out then, else null,
    // and whether approval to deliver in it anyway was acknowledged
    const blackout = useBlackoutApproval(form.route, form.newTime)
    const blackedOut = blackout.slot

    const validation = validateLogForm(form, EXCEPTION_REQUIRED, docks, blackout.clear, touched)

    const handleSubmit = async () => {
        setSubmitError('')
        if (validation.issues.length > 0) {
            setTouched(true)
            return
        }
        try {
            const updated = {...form, requestor: u.email, ...blackout.details}
            await api.post('/api/upload_exception', [updated])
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

    const handleReset = () => {
        setTouched(false)
        setSubmitError('')
        setForm(initialExceptionLog)
    };

    const handleDelete = async (entry: ExceptionLog) => {
        if (!window.confirm(`Delete the exception entry for load ${entry.loadNum} (route ${entry.route}, dock ${entry.dock})? This can't be undone.`)) return
        try {
            await api.delete('/api/delete_exception', {
                data: { loadNum: entry.loadNum, dock: entry.dock, trailer1: entry.trailer1 },
            })
            setEntries(prev => prev.filter(e => !sameEntry(e, entry)))
        } catch (error) {
            console.log(error)
            alert(serverReason(error, 'The entry was not deleted'))
        }
    }

    const handleEdit = (entry: ExceptionLog) => {
        setTouched(false)
        setEdited({ ...entry })
        setView(prev => prev === 0 ? 1 : 0)
    }

    const renderEntries = () => {
        const requestors = distinctRequestors(entries.map(e => e.requestor))
        const shown = entries.filter(e => matchesLogFilters({
            requestor: e.requestor, dock: e.dock, route: e.route, loadNum: e.loadNum,
            trailers: [e.trailer1, e.trailer2], at: atTime(e.newDate, e.newTime),
        }, filters))
        return (
            <div style={{
                display: 'flex',
                width: '90vw',
                height: '100%',
                justifyContent: 'center',
                alignItems: 'center',
                flexDirection: 'column'
            }}>
                <h1 onClick={() => setView(prev => prev === 0 ? 1 : 0)}>
                    Exception Log Entries
                </h1>
                <LogFilterBar filters={filters} setFilters={setFilters} requestors={requestors} docks={docks}
                    timeLabel="Schedule" shown={shown.length} total={entries.length} />
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                        <tr>
                            {[
                                '#', 'Requestor', 'Load #', 'Route', 'Scac', 'Trailer', 'Dock',
                                'Dock Sequence', 'First Supplier', 'Type', 'Status', 'Schedule Date',
                                'Schedule Time', 'End Date', 'End Time', 'Comment', 'Blackout Approved'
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
                        {shown.map((entry: ExceptionLog, index: number) => {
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
                                        {entry.requestor}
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
                                        {entry.trailer1}
                                    </td>
                                    <td>
                                        {entry.dock}
                                    </td>
                                    <td>
                                        {entry.dockSequence}
                                    </td>
                                    <td>
                                        {entry.supplier}
                                    </td>
                                    <td>
                                        {entry.type}
                                    </td>
                                    <td>
                                        {entry.status}
                                    </td>
                                    <td>
                                        {new Date(entry.newDate + 'T00:00:00').toLocaleDateString()}
                                    </td>
                                    <td>
                                        {entry.newTime}
                                    </td>
                                    <td>
                                        {new Date(entry.newEndDate + 'T00:00:00').toLocaleDateString()}
                                    </td>
                                    <td>
                                        {entry.newEndTime}
                                    </td>
                                    <td>
                                        {entry.comment}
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
        )
    }

    const renderForm = () => {
        return (
            <Paper elevation={2} sx={{ p: 3, maxWidth: 900, mx: "auto", borderRadius: 2 }}>
                {/* ── Header ── */}
                <Typography onClick={() => setView(prev => prev === 0 ? 1 : 0)} variant="h6" fontWeight={700} gutterBottom>
                    Exception Log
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
                                    if (reason !== 'reset') setForm((prev: ExceptionLogForm) => ({ ...prev, loadNum: value }))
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
                                    if (reason !== 'reset') setForm((prev: ExceptionLogForm) => ({ ...prev, route: value.toUpperCase() }))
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
                            <MenuItem value="">
                                <em>Select Dock</em>
                            </MenuItem>

                            {docks.map((dock) => (
                                <MenuItem key={dock} value={dock}>
                                {dock}
                                </MenuItem>
                            ))}
                            </Field>
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="dockSequence"
                                label="Dock Sequence"
                                value={form?.dockSequence ?? ""}
                                onChange={handleChange}
                            />
                        </Grid>
                    </Grid>

                    {/* ── Trailers & Supplier ── */}
                    <SectionLabel>Trailers &amp; Supplier</SectionLabel>
                    <Grid container spacing={2} mb={3}>
                        <Grid size={{ xs: 12, sm: 4 }}>
                            <Field
                                id="trailer1"
                                label="Trailer 1"
                                value={form?.trailer1 ?? ""}
                                onChange={handleChange}
                                {...validation.field('trailer1')}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                            <Field
                                id="trailer2"
                                label="Trailer 2"
                                value={form?.trailer2 ?? ""}
                                onChange={handleChange}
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

                    {/* ── Exception Details ── */}
                    <SectionLabel>Exception Details</SectionLabel>
                    <Grid container spacing={2} mb={3}>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="type"
                                label="Exception Type"
                                select
                                value={form?.type ?? ""}
                                onChange={handleSelectChange("type")}
                            >
                                {EXCEPTION_TYPES.map((t) => (
                                    <MenuItem key={t} value={t}>
                                        {t}
                                    </MenuItem>
                                ))}
                            </Field>
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="status"
                                label="Status"
                                select
                                value={form?.status ?? ""}
                                onChange={handleSelectChange("status")}
                            >
                                {STATUS_OPTIONS.map((s) => (
                                    <MenuItem key={s} value={s}>
                                        {s}
                                    </MenuItem>
                                ))}
                            </Field>
                        </Grid>
                    </Grid>

                    {form?.type === 'Expedite' && (
                        <Grid container spacing={2} alignItems="center" mb={2}>
                            <Grid size="auto">
                                <FormControlLabel
                                    label="Repower"
                                    control={
                                        <Checkbox
                                            checked={form?.isRepower ?? false}
                                            onChange={(e) => setForm((prev: ExceptionLogForm) => ({ ...prev, isRepower: e.target.checked, repowerLoadNum: '' }))}
                                        />
                                    }
                                />
                            </Grid>
                            {form?.isRepower && (
                                <Grid size={{ xs: 12, sm: 4 }}>
                                    <Autocomplete
                                        freeSolo
                                        options={repowerLmsSuggestions}
                                        getOptionLabel={(option) => typeof option === 'string' ? option : lmsLabel(option)}
                                        filterOptions={(options) => options}
                                        inputValue={form?.repowerLoadNum ?? ""}
                                        onInputChange={(_, value, reason) => {
                                            if (reason !== 'reset') setForm((prev: ExceptionLogForm) => ({ ...prev, repowerLoadNum: value }))
                                        }}
                                        onChange={(_, value) => {
                                            if (value && typeof value !== 'string') {
                                                setForm((prev: ExceptionLogForm) => ({
                                                    ...prev,
                                                    repowerLoadNum: value.load_no,
                                                    supplier:       '',
                                                    route:          value.route_id,
                                                    scac:           value.scac,
                                                    trailer1:       value.trailer,
                                                    trailer2:       value.trailer2,
                                                    dock:           value.dock,
                                                    dockSequence:   value.dock_sequence,
                                                    originalDate:   value.schedule_arrival_time ? value.schedule_arrival_time.slice(0, 10) : '',
                                                    originalTime:   value.schedule_arrival_time ? value.schedule_arrival_time.slice(11, 16) : '',
                                                    newDate:        value.schedule_arrival_time ? value.schedule_arrival_time.slice(0, 10) : '',
                                                    newTime:        value.schedule_arrival_time ? value.schedule_arrival_time.slice(11, 16) : '',
                                                    newEndDate:     (() => {
                                                        if (!value.schedule_arrival_time) return '';
                                                        const hour = parseInt(value.schedule_arrival_time.slice(11, 13));
                                                        if (hour >= 23) {
                                                            const [y, m, d] = value.schedule_arrival_time.slice(0, 10).split('-').map(Number);
                                                            const next = new Date(y, m - 1, d);
                                                            next.setDate(next.getDate() + 1);
                                                            return formatDate(next);
                                                        }
                                                        return value.schedule_arrival_time.slice(0, 10);
                                                    })(),
                                                    newEndTime:   (() => {
                                                        if (!value.schedule_arrival_time) return '';
                                                        const hour = parseInt(value.schedule_arrival_time.slice(11, 13));
                                                        const mins = value.schedule_arrival_time.slice(14, 16);
                                                        return hour >= 23 ? `00:${mins}` : `${String(hour + 1).padStart(2, '0')}:${mins}`;
                                                    })(),
                                                    comment:      value.route_id.toLowerCase().includes('y') ? 'One Way No Reload' : prev.status === 'Expedite' ? 'Duns: 123456789 Part: 12345678 RT' : prev.comment.replace('One Way No Reload', '').trim(),
                                                }))
                                                setRepowerLmsSuggestions([])
                                                firstSupplier.lookup(value.route_id)
                                            }
                                        }}
                                        renderOption={(props, option) => (
                                            <li {...props} key={typeof option === 'string' ? option : option.load_no}>
                                                {typeof option === 'string' ? option : lmsLabel(option)}
                                            </li>
                                        )}
                                        renderInput={(params) => (
                                            <TextField {...params} id="repowerLoadNum" label="Repower Load #" variant="outlined" fullWidth />
                                        )}
                                    />
                                </Grid>
                            )}
                        </Grid>
                    )}

                    {/* ── Original Schedule ── */}
                    <SectionLabel>Original Schedule</SectionLabel>
                    <Grid container spacing={2} mb={3}>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="originalDate"
                                label="Original Date"
                                type="date"
                                value={form?.originalDate ?? ""}
                                onChange={handleChange}
                                InputLabelProps={{ shrink: true }}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="originalTime"
                                label="Original Time"
                                type="time"
                                value={form?.originalTime ?? ""}
                                onChange={handleChange}
                                InputLabelProps={{ shrink: true }}
                            />
                        </Grid>
                    </Grid>

                    {/* ── New Schedule ── */}
                    <SectionLabel>New Schedule</SectionLabel>
                    <Grid container spacing={2} mb={3}>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="newDate"
                                label="New Date"
                                type="date"
                                value={form?.newDate ?? ""}
                                onChange={handleChange}
                                InputLabelProps={{ shrink: true }}
                                {...validation.field('newDate')}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="newTime"
                                label="New Time"
                                type="time"
                                value={form?.newTime ?? ""}
                                onChange={handleChange}
                                InputLabelProps={{ shrink: true }}
                                {...validation.field('newTime', blackedOut !== null ? blackoutMessage(form.route, blackedOut) : undefined)}
                                // Red for an unapproved blacked-out hour as well as a blank one
                                error={validation.missing('newTime') || !blackout.clear}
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
                        {dockCount !== null && (
                            <Grid size={{ xs: 12 }}>
                                <Typography variant="body1">
                                    Dock count for this hour: <strong>{dockCount}</strong>
                                    &nbsp;&nbsp;Dock count for this shift: <strong>{shiftCount}</strong>
                                </Typography>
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
                    <Grid container spacing={2} mb={3}>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="newEndDate"
                                label="New End Date"
                                type="date"
                                value={form?.newEndDate ?? ""}
                                onChange={handleChange}
                                InputLabelProps={{ shrink: true }}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <Field
                                id="newEndTime"
                                label="New End Time"
                                type="time"
                                value={form?.newEndTime ?? ""}
                                onChange={handleChange}
                                InputLabelProps={{ shrink: true }}
                            />
                        </Grid>
                    </Grid>

                    {/* ── Comment ── */}
                    <SectionLabel>Comment</SectionLabel>
                    <Grid container spacing={2} mb={4}>
                        <Grid size={{ xs: 12 }}>
                            <Field
                                id="comment"
                                label="Comment"
                                multiline
                                rows={4}
                                value={form?.comment ?? ""}
                                onChange={handleChange}
                            />
                        </Grid>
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
                            Submit Exception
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
        )
    }

    return (
        <>
            {view > 0 ? renderEntries() : renderForm()}
        </>
    );
}

export default ExLog