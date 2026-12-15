export type AppRouteMode = 'app' | 'portal' | 'landing';

export interface RouteLocationLike {
  pathname: string;
  search: string;
  hash: string;
}

export const resolveAppRouteMode = (locationLike: RouteLocationLike): AppRouteMode => {
  const pathname = (locationLike.pathname || '/').toLowerCase();
  const searchParams = new URLSearchParams(locationLike.search || '');
  const hashStr = (locationLike.hash || '').toLowerCase();

  const isPortal =
    pathname.startsWith('/portal/') ||
    pathname === '/portal' ||
    pathname.startsWith('/psb/') ||
    pathname === '/psb' ||
    searchParams.get('portal') === 'true' ||
    searchParams.has('portal') ||
    searchParams.get('psb') === 'true' ||
    searchParams.has('psb') ||
    hashStr.startsWith('#/portal/') ||
    hashStr.startsWith('#/psb/') ||
    hashStr.includes('psb=true') ||
    hashStr.includes('portal=true');

  if (isPortal) {
    return 'portal';
  }

  const isLanding =
    pathname === '/landing' ||
    pathname.startsWith('/landing/') ||
    searchParams.get('landing') === 'true' ||
    searchParams.get('page') === 'landing' ||
    searchParams.has('landing') ||
    hashStr === '#/landing' ||
    hashStr.startsWith('#/landing/');

  if (isLanding) {
    return 'landing';
  }

  return 'app';
};
