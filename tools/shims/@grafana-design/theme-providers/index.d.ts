import type { PropsWithChildren, ReactElement } from 'react';
export type ColorMode = 'light' | 'dark';
export function ColorModeProvider(props: PropsWithChildren<{ defaultColorMode?: ColorMode }>): ReactElement;
export function useColorMode(): { colorMode: ColorMode; setColorMode: (mode: ColorMode) => void };
export function PortalProvider(props: PropsWithChildren<{ defaultRoot?: HTMLElement }>): ReactElement;
export function usePortal(): { root: HTMLElement | null };
export function usePortalRoot(): HTMLElement | null;
