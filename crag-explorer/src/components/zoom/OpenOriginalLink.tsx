import { MdOpenInNew } from 'react-icons/md';
import Button from '../ui/Button';
import './OpenOriginalLink.scss';

interface OpenOriginalLinkProps {
  href: string;
}

/**
 * Opens the picture alone in a new tab, where the browser can save it. Inside
 * the zoom viewport the picture gets no context menu or long-press menu.
 */
function OpenOriginalLink({ href }: OpenOriginalLinkProps) {
  return (
    <Button
      as="a"
      variant="ghost"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="open-original"
    >
      <MdOpenInNew aria-hidden="true" />
      <span className="open-original__label">Open original</span>
    </Button>
  );
}

export default OpenOriginalLink;
