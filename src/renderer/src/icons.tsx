// Line icons for the app's own buttons and menus (Lucide: a free icon set in
// the same thin-line style as Notion's, whose own icons can't be reused).
// Pages still take any emoji; a page without one gets the line page icon.

import { isImageIcon } from '@shared/icon'
import { FileText } from 'lucide-react'

export {
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Copy,
  Eye,
  Download,
  FileDown,
  FileText,
  FileUp,
  FolderInput,
  FolderOpen,
  History,
  Monitor,
  Moon,
  MoreHorizontal,
  Palette,
  Pin,
  PinOff,
  Pencil,
  Plus,
  Presentation,
  Repeat2,
  Search,
  Sparkles,
  Settings,
  SquarePen,
  Star,
  Sun,
  Trash2,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'

/** A page's icon: its emoji if it has one, otherwise the line page icon. */
export function PageIcon({ icon, size = 16 }: { icon: string | null | undefined; size?: number }): React.JSX.Element {
  if (isImageIcon(icon)) return <img className="image-icon" src={icon} alt="" draggable={false} style={{ width: size, height: size }} />
  if (icon) return <span className="emoji-icon">{icon}</span>
  return <FileText className="line-page-icon" size={size} strokeWidth={1.6} />
}
