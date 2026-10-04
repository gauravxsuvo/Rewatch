import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  Bookmark,
  Check,
  CircleCheck,
  ChevronDown,
  ChevronUp,
  Compass,
  Ellipsis,
  EyeOff,
  FileText,
  Flag,
  GripVertical,
  Heart,
  House,
  Image,
  Info,
  LayoutGrid,
  List,
  LogOut,
  Menu,
  MessageCircle,
  MessagesSquare,
  Moon,
  NotebookText,
  Pencil,
  Plus,
  Repeat,
  Search,
  Settings,
  Shield,
  Smile,
  Sparkles,
  Star,
  Sun,
  Trash2,
  TriangleAlert,
  Upload,
  Users,
  X,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Every icon in the interface comes from Lucide (https://lucide.dev, ISC licence: free to use,
 * including commercially), so they share one grid, one stroke and one set of rounded ends.
 * They are 1em square and drawn in currentColor: size them with `size-*` and colour them with
 * `text-*`. They are decorative, so pair them with text or give the control an aria-label.
 */
export type IconProps = LucideProps;

const STROKE = 1.75;

function icon(Glyph: LucideIcon) {
  return function Icon({ className, ...props }: IconProps) {
    return (
      <Glyph
        size="1em"
        strokeWidth={STROKE}
        aria-hidden
        className={cn('shrink-0', className)}
        {...props}
      />
    );
  };
}

/** Actions */
export const CheckIcon = icon(Check);
export const PlusIcon = icon(Plus);
export const CloseIcon = icon(X);
export const RepeatIcon = icon(Repeat);
export const TrashIcon = icon(Trash2);
export const PencilIcon = icon(Pencil);
export const GripIcon = icon(GripVertical);
export const SearchIcon = icon(Search);

/** Direction */
export const ArrowUpIcon = icon(ArrowUp);
export const ArrowDownIcon = icon(ArrowDown);
export const ArrowRightIcon = icon(ArrowRight);
export const ArrowLeftIcon = icon(ArrowLeft);
export const ChevronUpIcon = icon(ChevronUp);
export const ChevronDownIcon = icon(ChevronDown);
export const EllipsisIcon = icon(Ellipsis);

/** The arrow that ends a link's text ("See all"), and the one that starts a "back to" link. */
const ARROW_IN_TEXT = 'inline-block size-[1.1em] align-[-0.2em]';
export const NextArrow = ({ className, ...props }: IconProps) => (
  <ArrowRightIcon className={cn(ARROW_IN_TEXT, className)} {...props} />
);
export const BackArrow = ({ className, ...props }: IconProps) => (
  <ArrowLeftIcon className={cn(ARROW_IN_TEXT, className)} {...props} />
);

/** Things people respond to */
const Heart_ = icon(Heart);
export const HeartIcon = ({ filled, ...props }: IconProps & { filled?: boolean }) => (
  <Heart_ {...props} fill={filled ? 'currentColor' : 'none'} />
);

const Bookmark_ = icon(Bookmark);
export const BookmarkIcon = ({ filled, ...props }: IconProps & { filled?: boolean }) => (
  <Bookmark_ {...props} fill={filled ? 'currentColor' : 'none'} />
);

export const CommentIcon = icon(MessageCircle);
export const BellIcon = icon(Bell);
export const FlagIcon = icon(Flag);
export const ShieldIcon = icon(Shield);
export const EyeOffIcon = icon(EyeOff);
export const CoverIcon = icon(Image);
export const ListIcon = icon(List);

/** A filled star, for ratings (no outline, so a half star can be cut from it). */
export const StarGlyph = ({ className, ...props }: IconProps) => (
  <Star
    size="1em"
    fill="currentColor"
    strokeWidth={0}
    aria-hidden
    className={cn('block max-w-none shrink-0', className)}
    {...props}
  />
);

/** Files and results */
export const UploadIcon = icon(Upload);
export const FileTextIcon = icon(FileText);
export const CheckCircleIcon = icon(CircleCheck);
export const AlertIcon = icon(TriangleAlert);

/** The side navigation and its More menu */
export const HomeIcon = icon(House);
export const CompassIcon = icon(Compass);
export const GridIcon = icon(LayoutGrid);
export const SmileIcon = icon(Smile);
export const ChatIcon = icon(MessagesSquare);
export const SparklesIcon = icon(Sparkles);
export const UsersIcon = icon(Users);
export const NotebookIcon = icon(NotebookText);
export const MenuIcon = icon(Menu);
export const SettingsIcon = icon(Settings);
export const SunIcon = icon(Sun);
export const MoonIcon = icon(Moon);
export const InfoIcon = icon(Info);
export const LogOutIcon = icon(LogOut);
