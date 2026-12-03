/** Required field entry: `[formKey, humanLabel]`. */
export type RequiredField<T> = readonly [keyof T & string, string]

export interface LogFormValidation<T> {
    /** Labels of missing or invalid fields (plus blackout approval when unacknowledged). */
    issues: string[]
    /** True after a submit attempt when a required field is blank. */
    missing: (key: keyof T & string) => boolean
    /** True after a submit attempt when `dock` is blank or not in `allowedDocks`. */
    dockError: boolean
    /** Helper text for `dock` when `dockError` is true. */
    dockHelper: string
}

/**
 * Validates required log form fields, dock membership, and blackout approval.
 * Field-level flags stay quiet until `touched` is true so a fresh form isn't all red.
 */
export function validateLogForm<T extends { dock?: string }>(
    form: T,
    required: readonly RequiredField<T>[],
    allowedDocks: readonly string[],
    blackoutClear: boolean,
    touched: boolean,
): LogFormValidation<T> {
    const isBlank = (key: keyof T & string) => !String(form?.[key] ?? '').trim()
    const dockVal = String(form?.dock ?? '').trim()
    const dockValid = !!dockVal && allowedDocks.includes(dockVal.toUpperCase())

    const issues = [
        ...required
            .filter(([key]) => (key === 'dock' ? !dockValid : isBlank(key)))
            .map(([key, label]) => (key === 'dock' && dockVal ? `${label} (invalid)` : label)),
        ...(blackoutClear ? [] : ['Blackout Approval']),
    ]

    const missing = (key: keyof T & string) => touched && isBlank(key)
    const dockError = touched && !dockValid
    const dockHelper = !dockError ? '' : dockVal ? 'Invalid dock' : 'Required'

    return { issues, missing, dockError, dockHelper }
}
