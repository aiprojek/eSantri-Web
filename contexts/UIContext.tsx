
import React, { createContext, useContext, useState, useCallback, useMemo, useRef } from 'react';
import { ToastData, ConfirmationState, AlertState } from '../types';

export interface UIActionsContextType {
    showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
    removeToast: (id: number) => void;
    showAlert: (title: string, message: string) => void;
    hideAlert: () => void;
    showConfirmation: (
        title: string,
        message: string,
        onConfirm: () => void | Promise<void>,
        options?: { confirmText?: string; confirmColor?: string }
    ) => void;
    hideConfirmation: () => void;
}

export interface UIModalsState {
    confirmation: ConfirmationState;
    alertModal: AlertState;
}

interface UIContextType extends UIActionsContextType, UIModalsState {
    toasts: ToastData[];
}

const UIActionsContext = createContext<UIActionsContextType | null>(null);
const UIToastContext = createContext<ToastData[] | null>(null);
const UIModalContext = createContext<UIModalsState | null>(null);

export const UIProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [toasts, setToasts] = useState<ToastData[]>([]);
    const [confirmation, setConfirmation] = useState<ConfirmationState>({
        isOpen: false, title: '', message: '', onConfirm: () => {},
    });
    const [alertModal, setAlertModal] = useState<AlertState>({ isOpen: false, title: '', message: '' });
    const toastSeqRef = useRef(0);

    const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
        toastSeqRef.current = (toastSeqRef.current + 1) % 1000;
        const id = Date.now() * 1000 + toastSeqRef.current;
        setToasts(prev => [...prev, { id, message, type }]);
    }, []);

    const removeToast = useCallback((id: number) => {
        setToasts(prev => prev.filter(toast => toast.id !== id));
    }, []);

    const showAlert = useCallback((title: string, message: string) => {
        setAlertModal({ isOpen: true, title, message });
    }, []);

    const hideAlert = useCallback(() => {
        setAlertModal(prev => ({ ...prev, isOpen: false }));
    }, []);

    const showConfirmation = useCallback((title: string, message: string, onConfirm: () => void | Promise<void>, options: { confirmText?: string; confirmColor?: string } = {}) => {
        setConfirmation({
            isOpen: true, title, message,
            onConfirm: async () => {
                setConfirmation(prev => ({ ...prev, isOpen: false }));
                try {
                    await onConfirm();
                } finally {
                    setConfirmation(prev => ({ ...prev, isOpen: false }));
                }
            },
            confirmText: options.confirmText, confirmColor: options.confirmColor
        });
    }, []);

    const hideConfirmation = useCallback(() => {
        setConfirmation(prev => ({ ...prev, isOpen: false }));
    }, []);

    const actionsValue = useMemo<UIActionsContextType>(() => ({
        showToast,
        removeToast,
        showAlert,
        hideAlert,
        showConfirmation,
        hideConfirmation,
    }), [showToast, removeToast, showAlert, hideAlert, showConfirmation, hideConfirmation]);

    const modalsValue = useMemo<UIModalsState>(() => ({
        confirmation,
        alertModal,
    }), [confirmation, alertModal]);

    return (
        <UIActionsContext.Provider value={actionsValue}>
            <UIModalContext.Provider value={modalsValue}>
                <UIToastContext.Provider value={toasts}>
                    {children}
                </UIToastContext.Provider>
            </UIModalContext.Provider>
        </UIActionsContext.Provider>
    );
};

export const useUIActions = () => {
    const context = useContext(UIActionsContext);
    if (!context) throw new Error('useUIActions must be used within a UIProvider');
    return context;
};

export const useUIToasts = () => {
    const context = useContext(UIToastContext);
    if (!context) throw new Error('useUIToasts must be used within a UIProvider');
    return context;
};

export const useUIModals = () => {
    const context = useContext(UIModalContext);
    if (!context) throw new Error('useUIModals must be used within a UIProvider');
    return context;
};

export const useUIContext = (): UIContextType => {
    const actions = useUIActions();
    const toasts = useUIToasts();
    const modals = useUIModals();
    return useMemo(() => ({
        toasts,
        confirmation: modals.confirmation,
        alertModal: modals.alertModal,
        ...actions,
    }), [toasts, modals.confirmation, modals.alertModal, actions]);
};
