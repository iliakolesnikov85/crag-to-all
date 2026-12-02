import React from 'react';
import { MdCloudOff } from 'react-icons/md';
import './SavedCopyNotice.scss';

/** Says the crag page shows the copy saved on this device while the app is online. */
const SavedCopyNotice: React.FC = () => (
  <p className="saved-copy-notice" role="status">
    <span className="saved-copy-notice__icon" aria-hidden="true">
      <MdCloudOff focusable="false" />
    </span>
    <span>
      <strong>Showing the copy saved on this device.</strong>{' '}
      The server could not be reached. This page updates by itself when the connection improves.
    </span>
  </p>
);

export default SavedCopyNotice;
