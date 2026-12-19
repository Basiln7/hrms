import { useCallback, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, ChevronDown, ChevronRight, LogOut, Menu, UserRound } from 'lucide-react';
import { useAuth, useMe } from '../context/AuthContext';
import { ThemeToggle } from './controls';
import { Avatar, useClickOutside } from './ui';

interface Props {
  /** Opens the menu as a drawer, where the screen is too narrow to keep it open. */
  onMenu: () => void;
  /** Whether the sidebar is folded down to its icons. */
  collapsed: boolean;
  onCollapse: () => void;
  /** The name of the section the page belongs to. */
  crumb: string;
}

export function Topbar({ onMenu, collapsed, onCollapse, crumb }: Props) {
  const { logout, unreadAnnouncements } = useAuth();
  const { employee } = useMe();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useClickOutside(menuRef, useCallback(() => setOpen(false), []), open);

  return (
    <header className="topbar">
      {/* One button in one place, doing what the width allows: a drawer on a phone, folding the sidebar on a desk. */}
      <button type="button" className="icon-btn only-mobile" onClick={onMenu} aria-label="Open navigation">
        <Menu size={20} />
      </button>
      <button type="button" className="icon-btn only-desktop" onClick={onCollapse} aria-label="Collapse the sidebar" aria-pressed={collapsed}>
        <Menu size={20} />
      </button>
      <nav className="crumbs" aria-label="Where you are">
        <Link to="/" className="only-desktop">
          Home
        </Link>
        <ChevronRight size={15} aria-hidden="true" className="only-desktop" />
        <span aria-current="page">{crumb}</span>
      </nav>
      <div className="topbar-spacer" />

      <div className="topbar-actions">
        <Link to="/announcements" className="icon-btn" aria-label={unreadAnnouncements > 0 ? `Announcements, ${unreadAnnouncements} unread` : 'Announcements'}>
          <Bell size={19} />
          {unreadAnnouncements > 0 && (
            <span className="bell-count" aria-hidden="true">
              {unreadAnnouncements > 9 ? '9+' : unreadAnnouncements}
            </span>
          )}
        </Link>
        <ThemeToggle />
        <div className="menu-wrap" ref={menuRef}>
          <button type="button" className="user-chip" onClick={() => setOpen((o) => !o)} aria-label="Account menu" aria-expanded={open} aria-haspopup="menu">
            <Avatar name={employee.name} person={employee} size={36} />
            <ChevronDown size={16} />
          </button>
          {open && (
            <div className="popover menu" role="menu">
              <div className="menu-head">
                <b>{employee.name}</b>
                <span>
                  {employee.role} · {employee.code}
                </span>
                <span>{employee.email}</span>
              </div>
              <button
                type="button"
                className="menu-item"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  navigate('/profile');
                }}
              >
                <UserRound size={17} /> My profile
              </button>
              <button type="button" className="menu-item" role="menuitem" onClick={() => void logout()}>
                <LogOut size={17} /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
