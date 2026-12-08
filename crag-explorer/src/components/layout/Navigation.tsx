import React, { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useCanManageCrag } from '../../auth/useAuthSession';
import { useCrag } from '../../context/CragContext';
import './Navigation.scss';

interface NavTab {
  path: string;
  label: string;
}

const Navigation: React.FC = () => {
  const location = useLocation();
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const { crag, getUrl } = useCrag();
  const showAuthors = useCanManageCrag(crag.id);

  const mainTabs: NavTab[] = [
    { path: `/routes`, label: 'Routes' },
    { path: `/map`, label: 'Map' },
    { path: `/download`, label: 'Download' }
  ];

  const authorsTab: NavTab = { path: `/authors`, label: 'Authors' };

  // The overview is the crag's main page, so its path is the crag root.
  const dropdownTabs: NavTab[] = [
    { path: '', label: 'Overview' },
    { path: `/description`, label: 'Description' },
    { path: `/photos`, label: 'Photos' },
    ...(showAuthors ? [authorsTab] : []),
  ];

  const allTabs: NavTab[] = [
    { path: '', label: 'Overview' },
    { path: `/routes`, label: 'Routes' },
    { path: `/map`, label: 'Map' },
    { path: `/download`, label: 'Download' },
    { path: `/description`, label: 'Description' },
    { path: `/photos`, label: 'Photos' },
    ...(showAuthors ? [authorsTab] : []),
  ];

  // Ignore a trailing slash so /id/ still marks the Overview tab active.
  const stripTrailingSlash = (path: string) =>
    path.length > 1 ? path.replace(/\/+$/, '') : path;
  const isActive = (tabPath: string) =>
    stripTrailingSlash(location.pathname) === stripTrailingSlash(getUrl(tabPath));

  const closeDropdown = () => {
    setIsDropdownOpen(false);
  };

  return (
    <div className="tab-navigation">
      {/* Mobile: Show dropdown and main tabs */}
      <div className="mobile-nav">        
        {mainTabs.map(tab => (
          <Link
            key={tab.path}
            to={getUrl(tab.path)}
            className={`tab-button ${isActive(tab.path) ? 'active' : ''}`}
            onClick={closeDropdown}
          >
            {tab.label}
          </Link>
        ))}
        <div className="dropdown-container">
          <button
            className={`dropdown-button ${isDropdownOpen ? 'active' : ''}`}
            onClick={() => setIsDropdownOpen(!isDropdownOpen)}
          >
            ⋯
          </button>
          {isDropdownOpen && (
            <div className="dropdown-menu">
              {dropdownTabs.map(tab => (
                <Link
                  key={tab.path}
                  to={getUrl(tab.path)}
                  className={`dropdown-item ${isActive(tab.path) ? 'active' : ''}`}
                  onClick={closeDropdown}
                >
                  {tab.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Desktop: Show all tabs */}
      <div className="desktop-nav">
        {allTabs.map(tab => (
          <Link
            key={tab.path}
            to={getUrl(tab.path)}
            className={`tab-button ${isActive(tab.path) ? 'active' : ''}`}
          >
            {tab.label}
          </Link>
        ))}
      </div>
    </div>
  );
};

export default Navigation; 