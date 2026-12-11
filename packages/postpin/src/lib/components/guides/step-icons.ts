import Circle from "@lucide/svelte/icons/circle";
import Locate from "@lucide/svelte/icons/locate";
import MessageSquareReply from "@lucide/svelte/icons/message-square-reply";
import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
import ChevronRight from "@lucide/svelte/icons/chevron-right";
import Copy from "@lucide/svelte/icons/copy";
import Globe from "@lucide/svelte/icons/globe";
import DiamondPlus from "@lucide/svelte/icons/diamond-plus";
import MoveHorizontal from "@lucide/svelte/icons/move-horizontal";
import Pause from "@lucide/svelte/icons/pause";
import Play from "@lucide/svelte/icons/play";
import Plus from "@lucide/svelte/icons/plus";
import Send from "@lucide/svelte/icons/send";
import UserGroup from "@lucide/svelte/icons/user-group";
import ShareArrow from "#lib/components/icons/ShareArrow.svelte";
import type { Component } from "svelte";
import type { StepIcon } from "./tour.ts";

/** The icons step texts may show (`icon()` in tour.ts): the same ones as on the buttons */
export const STEP_ICON_COMPONENTS: Record<StepIcon, Component<{ class?: string }>> = {
	play: Play,
	pause: Pause,
	"diamond-plus": DiamondPlus,
	circle: Circle,
	locate: Locate,
	"message-square-reply": MessageSquareReply,
	send: Send,
	plus: Plus,
	"share-arrow": ShareArrow,
	copy: Copy,
	"move-horizontal": MoveHorizontal,
	"chevrons-up-down": ChevronsUpDown,
	"chevron-right": ChevronRight,
	"user-group": UserGroup,
	globe: Globe,
};
