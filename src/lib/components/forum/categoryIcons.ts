/*
 * A category's icon (its `icon`, a lucide name), for the layouts that draw one (Classic's forum
 * rows). Kept out of CategoryChip, which every page draws: importing these icons is for the code
 * that shows them.
 */
import BellIcon from '@lucide/svelte/icons/bell';
import BookOpenIcon from '@lucide/svelte/icons/book-open';
import BriefcaseIcon from '@lucide/svelte/icons/briefcase';
import BugIcon from '@lucide/svelte/icons/bug';
import CalendarIcon from '@lucide/svelte/icons/calendar';
import CameraIcon from '@lucide/svelte/icons/camera';
import CircleQuestionMarkIcon from '@lucide/svelte/icons/circle-question-mark';
import CodeIcon from '@lucide/svelte/icons/code';
import CoffeeIcon from '@lucide/svelte/icons/coffee';
import FileTextIcon from '@lucide/svelte/icons/file-text';
import FlagIcon from '@lucide/svelte/icons/flag';
import FolderIcon from '@lucide/svelte/icons/folder';
import Gamepad2Icon from '@lucide/svelte/icons/gamepad-2';
import GiftIcon from '@lucide/svelte/icons/gift';
import GlobeIcon from '@lucide/svelte/icons/globe';
import GraduationCapIcon from '@lucide/svelte/icons/graduation-cap';
import HashIcon from '@lucide/svelte/icons/hash';
import HeartIcon from '@lucide/svelte/icons/heart';
import ImageIcon from '@lucide/svelte/icons/image';
import InfoIcon from '@lucide/svelte/icons/info';
import LifeBuoyIcon from '@lucide/svelte/icons/life-buoy';
import LightbulbIcon from '@lucide/svelte/icons/lightbulb';
import MailIcon from '@lucide/svelte/icons/mail';
import MapPinIcon from '@lucide/svelte/icons/map-pin';
import MegaphoneIcon from '@lucide/svelte/icons/megaphone';
import MessageCircleIcon from '@lucide/svelte/icons/message-circle';
import MessageSquareIcon from '@lucide/svelte/icons/message-square';
import NewspaperIcon from '@lucide/svelte/icons/newspaper';
import PaletteIcon from '@lucide/svelte/icons/palette';
import RocketIcon from '@lucide/svelte/icons/rocket';
import SettingsIcon from '@lucide/svelte/icons/settings';
import ShieldIcon from '@lucide/svelte/icons/shield';
import SparklesIcon from '@lucide/svelte/icons/sparkles';
import StarIcon from '@lucide/svelte/icons/star';
import TrophyIcon from '@lucide/svelte/icons/trophy';
import UsersIcon from '@lucide/svelte/icons/users';
import WrenchIcon from '@lucide/svelte/icons/wrench';
import ZapIcon from '@lucide/svelte/icons/zap';

const ICONS: Record<string, typeof HashIcon> = {
	bell: BellIcon,
	'book-open': BookOpenIcon,
	briefcase: BriefcaseIcon,
	bug: BugIcon,
	calendar: CalendarIcon,
	camera: CameraIcon,
	'circle-help': CircleQuestionMarkIcon,
	'circle-question-mark': CircleQuestionMarkIcon,
	'help-circle': CircleQuestionMarkIcon,
	code: CodeIcon,
	coffee: CoffeeIcon,
	'file-text': FileTextIcon,
	flag: FlagIcon,
	folder: FolderIcon,
	'gamepad-2': Gamepad2Icon,
	gift: GiftIcon,
	globe: GlobeIcon,
	'graduation-cap': GraduationCapIcon,
	hash: HashIcon,
	heart: HeartIcon,
	image: ImageIcon,
	info: InfoIcon,
	'life-buoy': LifeBuoyIcon,
	lightbulb: LightbulbIcon,
	mail: MailIcon,
	'map-pin': MapPinIcon,
	megaphone: MegaphoneIcon,
	'message-circle': MessageCircleIcon,
	'message-square': MessageSquareIcon,
	newspaper: NewspaperIcon,
	palette: PaletteIcon,
	rocket: RocketIcon,
	settings: SettingsIcon,
	shield: ShieldIcon,
	sparkles: SparklesIcon,
	star: StarIcon,
	trophy: TrophyIcon,
	users: UsersIcon,
	wrench: WrenchIcon,
	zap: ZapIcon
};

/** The icon component for a category `icon` name (lucide names), `hash` when unknown. */
export function categoryIcon(name: string | null | undefined): typeof HashIcon {
	return (name && ICONS[name]) || HashIcon;
}
