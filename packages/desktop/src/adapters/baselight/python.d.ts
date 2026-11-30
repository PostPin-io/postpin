// The Baselight script is bundled as text (build.mjs: loader ".py": "text")
declare module "*.py" {
	const text: string;
	export default text;
}
