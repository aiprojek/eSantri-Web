import { describe, expect, it } from 'vitest';
import { resolveAppRouteMode } from '../utils/appRoutes';

describe('resolveAppRouteMode', () => {
  it('resolves /landing paths, query parameters, and hash routes to landing mode', () => {
    expect(resolveAppRouteMode({ pathname: '/landing', search: '', hash: '' })).toBe('landing');
    expect(resolveAppRouteMode({ pathname: '/landing/', search: '', hash: '' })).toBe('landing');
    expect(resolveAppRouteMode({ pathname: '/landing/fitur', search: '', hash: '' })).toBe('landing');
    expect(resolveAppRouteMode({ pathname: '/', search: '?landing=true', hash: '' })).toBe('landing');
    expect(resolveAppRouteMode({ pathname: '/', search: '?page=landing', hash: '' })).toBe('landing');
    expect(resolveAppRouteMode({ pathname: '/', search: '', hash: '#/landing' })).toBe('landing');
  });

  it('preserves portal and psb route precedence over landing', () => {
    expect(resolveAppRouteMode({ pathname: '/portal/abc', search: '', hash: '' })).toBe('portal');
    expect(resolveAppRouteMode({ pathname: '/psb/daftar', search: '', hash: '' })).toBe('portal');
    expect(resolveAppRouteMode({ pathname: '/', search: '?portal=true', hash: '' })).toBe('portal');
    expect(resolveAppRouteMode({ pathname: '/', search: '?psb=true', hash: '' })).toBe('portal');
    expect(resolveAppRouteMode({ pathname: '/', search: '', hash: '#/psb/form' })).toBe('portal');
  });

  it('defaults standard application paths to app mode', () => {
    expect(resolveAppRouteMode({ pathname: '/', search: '', hash: '' })).toBe('app');
    expect(resolveAppRouteMode({ pathname: '/index.html', search: '', hash: '' })).toBe('app');
  });
});
