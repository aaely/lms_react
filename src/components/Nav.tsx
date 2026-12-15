import { useState, useRef } from 'react'
import { useAtom } from 'jotai'
import { logout } from '../utils/api'
import { user } from '../signals/signals'
import WsStatus from './WsStatus'
import { isSheetOnly } from '../utils/roleAccess'

const linkStyle: React.CSSProperties = {
    color: 'limegreen',
    textDecoration: 'none',
    fontSize: 13,
    fontWeight: 500,
    letterSpacing: '0.03em',
}

const dropdownItemStyle: React.CSSProperties = {
    display: 'block',
    padding: '9px 16px',
    color: 'limegreen',
    textDecoration: 'none',
    fontSize: 13,
    fontWeight: 500,
    whiteSpace: 'nowrap',
}

function Dropdown({ label, children }: { label: string; children: React.ReactNode }) {
    const [open, setOpen] = useState(false)
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const handleEnter = () => {
        if (closeTimer.current) clearTimeout(closeTimer.current)
        setOpen(true)
    }

    const handleLeave = () => {
        closeTimer.current = setTimeout(() => setOpen(false), 150)
    }

    return (
        <div
            style={{ position: 'relative' }}
            onMouseEnter={handleEnter}
            onMouseLeave={handleLeave}
        >
            <span style={{ ...linkStyle, cursor: 'pointer', userSelect: 'none' }}>
                {label} ▾
            </span>
            {open && (
                <div
                    onMouseEnter={handleEnter}
                    onMouseLeave={handleLeave}
                    style={{
                        position:        'absolute',
                        top:             '100%',
                        left:            '50%',
                        transform:       'translateX(-50%)',
                        marginTop:       6,
                        background:      '#222',
                        border:          '1px solid #444',
                        borderRadius:    6,
                        boxShadow:       '0 4px 12px rgba(0,0,0,0.4)',
                        zIndex:          2000,
                        minWidth:        160,
                        paddingBlock:    4,
                    }}>
                    {children}
                </div>
            )}
        </div>
    )
}

export default function Nav() {
    const [u] = useAtom(user)
    const sheetOnly = isSheetOnly(u.role)
    return (
        <div style={{
            display:         'flex',
            position:        'fixed',
            top:             0,
            left:            0,
            zIndex:          1000,
            alignItems:      'center',
            gap:             24,
            paddingInline:   24,
            width:           '100vw',
            height:          '7vh',
            backgroundColor: '#333',
            color:           'limegreen',
            boxSizing:       'border-box',
        }}>
            {/* Dock, security, VAA and Universal can only open the two sheets (utils/roleAccess) */}
            {sheetOnly ? (
                <>
                    <a href="/live"      style={linkStyle}>Schedule</a>
                    <a href="/nextShift" style={linkStyle}>Next Shift</a>
                </>
            ) : (
            <>
            <a href="/" style={linkStyle}>Home</a>

            <Dropdown label="Schedule">
                <a href="/live"        style={dropdownItemStyle}>Schedule</a>
                <a href="/nextShift"   style={dropdownItemStyle}>Next Shift</a>
                <a href="/past"        style={dropdownItemStyle}>Past Shifts</a>
            </Dropdown>
            
            {/*<a href="/calendar"    style={linkStyle}>Floater Calendar</a>*/}
            {u.role === 'admin' && (
                <Dropdown label="Part Monitoring">
                    <a href="/scan"              style={dropdownItemStyle}>Scan</a>
                    <a href="/hot"               style={dropdownItemStyle}>Hot Parts</a>
                    <a href="/partAlerts"        style={dropdownItemStyle}>Part Alerts</a>
                    <a href="/manageContacts"    style={dropdownItemStyle}>Manage Contacts</a>
                </Dropdown>
            )}

            <Dropdown label="Schedule Building">
                <a href="/rail"         style={dropdownItemStyle}>Rail Drill</a>
                <a href="/io"           style={dropdownItemStyle}>IO Scheduling</a>
                <a href="/exception"    style={dropdownItemStyle}>Exception Log</a>
                <a href="/dy"           style={dropdownItemStyle}>DY Log</a>
                <a href="/route"        style={dropdownItemStyle}>Route Lookup</a>
                <a href="/conflict"     style={dropdownItemStyle}>Conflicting Loads</a>
                {(u.role === 'admin' || u.role === 'manager' || u.role === 'receiving' || u.role === 'mfu') && (
                    <>
                        <a href="/shiftBuilder" style={dropdownItemStyle}>Shift Builder</a>
                    </>
                )}
                {(u.role === 'admin' || u.role === 'manager' || u.role === 'receiving' || u.role === 'mfu') && (
                    <>
                        <a href="/dockCapacity"   style={dropdownItemStyle}>Dock Capacity</a>
                        <a href="/routeBlackouts" style={dropdownItemStyle}>Route Blackouts</a>
                    </>
                )}
            </Dropdown>

            <Dropdown label="Team Links">
                <a target="_blank" rel="noopener noreferrer" href="https://docs.google.com/spreadsheets/d/1tcQtN1tCDZ6yotoKinb6O_zhcMWyJqPeuw73ifUVh5g/edit?pli=1&gid=910352841#gid=910352841" style={dropdownItemStyle}>Contact Sheet</a>
                <a target="_blank" rel="noopener noreferrer" href="https://docs.google.com/spreadsheets/d/13tw2iGzSb-g4INSQyV9jVCKQjWnadusJtnU1CX7U-Ko/edit?gid=1249046154#gid=1249046154"     style={dropdownItemStyle}>IO Contacts</a>
                <a target="_blank" rel="noopener noreferrer" href="https://docs.google.com/spreadsheets/d/1nDuj9k1pUKXjNFleragispFF2moNzTU4T6UWuXbf9qE/edit?gid=1415971554#gid=1415971554"     style={dropdownItemStyle}>5 Day Work Week</a>
                <a target="_blank" rel="noopener noreferrer" href="https://docs.google.com/spreadsheets/d/1oW9FVV8kI62RICTiUPIej9_bjTeOqKRVlxgFayv8xVc/edit?gid=2037632244#gid=2037632244"     style={dropdownItemStyle}>1st Shift Deck Splits</a>
                <a target="_blank" rel="noopener noreferrer" href="https://docs.google.com/spreadsheets/d/1BuwKFEfeBwwnzzWc4j-PKgtlJ2-SyLG1cVESk4W91A8/edit?gid=104069384#gid=104069384"       style={dropdownItemStyle}>2nd Shift Deck Splits</a>
                <a target="_blank" rel="noopener noreferrer" href="https://docs.google.com/spreadsheets/d/1BuwKFEfeBwwnzzWc4j-PKgtlJ2-SyLG1cVESk4W91A8/edit?gid=104069384#gid=104069384"       style={dropdownItemStyle}>3rd Shift Deck Splits</a>
            </Dropdown>

            <a href="/refreshData" style={linkStyle}>Refresh Data</a>
            <a href="/audit"       style={linkStyle}>Event Log</a>
            </>
            )}
            
            <WsStatus />

            <div onClick={logout}  style={{ ...linkStyle, cursor: 'pointer' }}>
                Logout
            </div>
        </div>
    )
}
