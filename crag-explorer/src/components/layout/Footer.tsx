import React from 'react';
import { Link } from 'react-router';
import './Footer.scss';

const Footer: React.FC = () => {
  return (
    <footer className="footer">
      <div className="footer-content">
        <div className="footer-links">
          <Link to="/about" className="footer-link">
            Created by Roshka Team
          </Link>
          <span className="footer-separator">•</span>
          <a
            href="https://github.com/iliakolesnikov85/crag-to-all"
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
};

export default Footer; 