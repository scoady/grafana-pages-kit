// Local shim for the private @grafana-design/theme-providers. See ../README.md.
import { createContext, createElement, useContext, useMemo, useState } from 'react';

const ColorModeContext = createContext({ colorMode: 'dark', setColorMode: () => {} });

export function ColorModeProvider({ defaultColorMode = 'dark', children }) {
  const [colorMode, setColorMode] = useState(defaultColorMode);
  const value = useMemo(() => ({ colorMode, setColorMode }), [colorMode]);
  return createElement(ColorModeContext.Provider, { value }, children);
}

export const useColorMode = () => useContext(ColorModeContext);

const PortalContext = createContext({ root: typeof document === 'undefined' ? null : document.body });

export function PortalProvider({ defaultRoot, children }) {
  const value = useMemo(() => ({ root: defaultRoot ?? document.body }), [defaultRoot]);
  return createElement(PortalContext.Provider, { value }, children);
}

export const usePortal = () => useContext(PortalContext);
export const usePortalRoot = () => useContext(PortalContext).root;
