import React, { useEffect, useRef, useState } from 'react';
import {
    ddMmYyyyToIso,
    isDateWithinBounds,
    isoToDdMmYyyy,
    maskDdMmYyyyInput,
    normalizeIsoDate,
    splitDateInputClasses,
} from '../../utils/dateInputUtils';

export interface DateInputProps
    extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange'> {
    value?: string | null;
    defaultValue?: string;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onValueChange?: (iso: string) => void;
    wrapperClassName?: string;
    hideIcon?: boolean;
}

const createSyntheticEvent = (
    targetEl: HTMLInputElement | null,
    name: string | undefined,
    id: string | undefined,
    value: string
): React.ChangeEvent<HTMLInputElement> => {
    const fakeTarget = {
        value,
        name: name || targetEl?.name || '',
        id: id || targetEl?.id || '',
        type: 'date',
        dataset: targetEl?.dataset || {},
    } as unknown as HTMLInputElement;

    return {
        target: fakeTarget,
        currentTarget: fakeTarget,
        bubbles: true,
        cancelable: true,
        defaultPrevented: false,
        preventDefault: () => {},
        stopPropagation: () => {},
        isDefaultPrevented: () => false,
        isPropagationStopped: () => false,
        persist: () => {},
        nativeEvent: new Event('change'),
        timeStamp: Date.now(),
        type: 'change',
    } as unknown as React.ChangeEvent<HTMLInputElement>;
};

/**
 * Standardized Indonesian date input displaying and accepting `dd/mm/yyyy` regardless of browser/OS locale,
 * while keeping canonical ISO `YYYY-MM-DD` values for state, validation, and backend persistence.
 */
export const DateInput = React.forwardRef<HTMLInputElement, DateInputProps>(function DateInput(
    {
        value,
        defaultValue,
        onChange,
        onValueChange,
        onBlur,
        className,
        wrapperClassName: customWrapperClassName,
        placeholder = 'dd/mm/yyyy',
        min,
        max,
        disabled,
        readOnly,
        required,
        name,
        id,
        title,
        autoFocus,
        hideIcon = false,
        ...rest
    },
    forwardedRef
) {
    const isControlled = value !== undefined;
    const minIso = typeof min === 'string' ? normalizeIsoDate(min) : '';
    const maxIso = typeof max === 'string' ? normalizeIsoDate(max) : '';

    const normalizedControlledIso = isControlled ? normalizeIsoDate(value) : '';
    const [internalIso, setInternalIso] = useState<string>(() =>
        isControlled ? normalizedControlledIso : normalizeIsoDate(defaultValue)
    );
    const activeIso = isControlled ? normalizedControlledIso : internalIso;

    const [displayText, setDisplayText] = useState<string>(() => isoToDdMmYyyy(activeIso));
    const [hasError, setHasError] = useState(false);

    const textRef = useRef<HTMLInputElement | null>(null);
    const nativePickerRef = useRef<HTMLInputElement | null>(null);
    const lastEmittedIsoRef = useRef<string>(activeIso);

    // Sync visible text whenever parent value changes externally
    useEffect(() => {
        if (!isControlled) return;
        const nextIso = normalizeIsoDate(value);
        if (nextIso !== lastEmittedIsoRef.current) {
            lastEmittedIsoRef.current = nextIso;
            setDisplayText(isoToDdMmYyyy(nextIso));
            setHasError(false);
            if (textRef.current) {
                textRef.current.setCustomValidity('');
            }
        } else if (!nextIso && displayText.length === 10 && !hasError) {
            // Parent explicitly cleared value
            setDisplayText('');
        }
    }, [isControlled, value, displayText.length, hasError]);

    const setValidityMessage = (msg: string) => {
        if (textRef.current) {
            textRef.current.setCustomValidity(msg);
        }
    };

    const emitIso = (nextIso: string) => {
        lastEmittedIsoRef.current = nextIso;
        if (!isControlled) {
            setInternalIso(nextIso);
        }
        onValueChange?.(nextIso);
        if (onChange) {
            onChange(createSyntheticEvent(textRef.current, name, id, nextIso));
        }
    };

    const applyMaskedText = (rawValue: string, isPasteOrPicker = false) => {
        const masked = maskDdMmYyyyInput(rawValue);
        setDisplayText(masked);

        if (!masked) {
            setHasError(false);
            setValidityMessage('');
            if (activeIso !== '') {
                emitIso('');
            }
            return;
        }

        if (masked.length === 10) {
            const iso = ddMmYyyyToIso(masked);
            if (!iso) {
                setHasError(true);
                setValidityMessage('Tanggal tidak valid. Gunakan format dd/mm/yyyy.');
                return;
            }
            if (!isDateWithinBounds(iso, minIso, maxIso)) {
                setHasError(true);
                if (minIso && iso < minIso) {
                    setValidityMessage(`Tanggal minimal ${isoToDdMmYyyy(minIso)}.`);
                } else if (maxIso && iso > maxIso) {
                    setValidityMessage(`Tanggal maksimal ${isoToDdMmYyyy(maxIso)}.`);
                } else {
                    setValidityMessage('Tanggal berada di luar rentang yang diizinkan.');
                }
                return;
            }
            setHasError(false);
            setValidityMessage('');
            if (iso !== activeIso || isPasteOrPicker) {
                emitIso(iso);
            }
        } else {
            // Partial entry — do not mark error until blur
            setHasError(false);
            setValidityMessage('');
        }
    };

    const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        applyMaskedText(e.target.value, false);
    };

    const handleTextPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
        const pasted = e.clipboardData?.getData('text');
        if (!pasted) return;
        e.preventDefault();
        applyMaskedText(pasted, true);
    };

    const handleTextBlur = (e: React.FocusEvent<HTMLInputElement>) => {
        const trimmed = displayText.trim();
        if (!trimmed) {
            setHasError(false);
            setValidityMessage('');
            if (activeIso !== '') {
                emitIso('');
            }
        } else if (trimmed.length < 10) {
            setHasError(true);
            setValidityMessage('Lengkapi tanggal dengan format dd/mm/yyyy.');
        } else {
            const iso = ddMmYyyyToIso(trimmed);
            if (!iso) {
                setHasError(true);
                setValidityMessage('Tanggal tidak valid. Gunakan format dd/mm/yyyy.');
            } else if (!isDateWithinBounds(iso, minIso, maxIso)) {
                setHasError(true);
                setValidityMessage(
                    minIso && iso < minIso
                        ? `Tanggal minimal ${isoToDdMmYyyy(minIso)}.`
                        : maxIso && iso > maxIso
                            ? `Tanggal maksimal ${isoToDdMmYyyy(maxIso)}.`
                            : 'Tanggal berada di luar rentang yang diizinkan.'
                );
            } else {
                setHasError(false);
                setValidityMessage('');
                if (iso !== activeIso) {
                    emitIso(iso);
                }
            }
        }
        onBlur?.(e);
    };

    const handleNativePickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const pickedIso = normalizeIsoDate(e.target.value);
        if (!pickedIso) {
            setDisplayText('');
            setHasError(false);
            setValidityMessage('');
            emitIso('');
            return;
        }
        setDisplayText(isoToDdMmYyyy(pickedIso));
        setHasError(false);
        setValidityMessage('');
        emitIso(pickedIso);
    };

    const handlePickerTriggerClick = () => {
        if (disabled || readOnly) return;
        const picker = nativePickerRef.current;
        if (!picker) return;
        try {
            if (typeof (picker as HTMLInputElement & { showPicker?: () => void }).showPicker === 'function') {
                (picker as HTMLInputElement & { showPicker?: () => void }).showPicker();
            } else {
                picker.focus();
                picker.click();
            }
        } catch {
            picker.focus();
        }
    };

    const handleRef = (el: HTMLInputElement | null) => {
        textRef.current = el;
        if (typeof forwardedRef === 'function') {
            forwardedRef(el);
        } else if (forwardedRef) {
            forwardedRef.current = el;
        }
    };

    const { wrapperClassName: splitWrapper, inputClassName: splitInput } = splitDateInputClasses(className);
    const mergedWrapperClass = [
        'relative flex items-center min-w-0',
        splitWrapper,
        customWrapperClassName || '',
    ]
        .filter(Boolean)
        .join(' ');

    const isCompact =
        /\b(?:text-\[10px\]|text-\[11px\]|text-xs|py-0\.5|py-1|px-1|px-1\.5|p-1|h-7|h-8)\b/.test(
            className || ''
        );
    const rightPadClass = hideIcon ? '' : isCompact ? 'pr-6' : 'pr-8';
    const errorClass = hasError ? '!border-red-500 !ring-1 !ring-red-400' : '';

    return (
        <div className={mergedWrapperClass}>
            <input
                {...rest}
                ref={handleRef}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                id={id}
                value={displayText}
                onChange={handleTextChange}
                onPaste={handleTextPaste}
                onBlur={handleTextBlur}
                placeholder={placeholder}
                disabled={disabled}
                readOnly={readOnly}
                required={required}
                autoFocus={autoFocus}
                title={title || 'Format tanggal: dd/mm/yyyy (Hari/Bulan/Tahun)'}
                data-date-format="dd/mm/yyyy"
                aria-invalid={hasError || undefined}
                className={`w-full ${splitInput} ${rightPadClass} ${errorClass}`.trim()}
            />
            {name && <input type="hidden" name={name} value={activeIso} />}
            {!hideIcon && !disabled && !readOnly && (
                <div
                    className={`absolute inset-y-0 right-0 flex items-center justify-center ${isCompact ? 'w-6' : 'w-8'} overflow-hidden`}
                    title="Pilih tanggal dari kalender"
                >
                    <button
                        type="button"
                        tabIndex={-1}
                        onClick={handlePickerTriggerClick}
                        className="flex items-center justify-center w-full h-full text-slate-400 hover:text-slate-700 cursor-pointer pointer-events-none"
                        aria-label="Pilih tanggal"
                    >
                        <i className={`bi bi-calendar3 ${isCompact ? 'text-[10px]' : 'text-xs'}`} />
                    </button>
                    <input
                        ref={nativePickerRef}
                        type="date"
                        tabIndex={-1}
                        aria-hidden="true"
                        value={activeIso}
                        min={minIso || undefined}
                        max={maxIso || undefined}
                        onChange={handleNativePickerChange}
                        onClick={(e) => {
                            const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
                            try {
                                if (typeof el.showPicker === 'function') {
                                    el.showPicker();
                                }
                            } catch {
                                // Ignore on browsers that auto-open native picker or restrict showPicker
                            }
                        }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                </div>
            )}
            {!hideIcon && (disabled || readOnly) && (
                <span
                    className={`pointer-events-none absolute inset-y-0 right-0 flex items-center justify-center ${isCompact ? 'w-6' : 'w-8'} text-slate-300`}
                >
                    <i className={`bi bi-calendar3 ${isCompact ? 'text-[10px]' : 'text-xs'}`} />
                </span>
            )}
        </div>
    );
});

export default DateInput;
