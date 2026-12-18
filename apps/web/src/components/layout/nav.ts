import { Home, Settings } from 'lucide-react';
import { navItems } from '@/modules/registry';
import type { NavItem } from '@/modules/types';

/** Core entries around the module nav: Home first, Settings last. */
export const homeNav: NavItem = { to: '/', label: 'Home', icon: Home, order: 0, primary: true };
export const settingsNav: NavItem = { to: '/settings', label: 'Settings', icon: Settings, order: 1000 };
export const allNav: NavItem[] = [homeNav, ...navItems, settingsNav];
