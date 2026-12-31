// Stable geometric marks help distinguish similarly named profiles without
// loading a remote favicon or inspecting the active site's URL.
const marks = [
    ['teal', 'M2 18 10 4l4 7 2.5-4L23 18h-5l-2-3-2 3-4-7-4 7z'],
    ['violet', 'M3 6 12 2l9 4-9 4ZM3 9l9 4 9-4v4l-9 4-9-4zM3 16l9 4 9-4v3l-9 4-9-4z'],
    ['amber', 'M4 5h16v14H4zM8 9v6h8V9Z'],
    ['blue', 'M12 2 22 12 12 22 2 12zM12 7 7 12l5 5 5-5z'],
    ['amber', 'M2 12a10 10 0 0120 0H2zm2 2h16v2H4zm3 4h10v2H7z'],
    ['teal', 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z'],
    ['rose', 'M12 2 22 8 12 22 2 8zM7 9l5 7 5-7z'],
    ['blue', 'M3 20V4h4l10 10V4h4v16h-4L7 10v10Z'],
    ['green', 'M4 11 12 3l8 8-4 1 4 5h-6v4h-4v-4H4l4-5Z'],
    ['violet', 'M12 3a9 9 0 1 0 .1 0M12 8a4 4 0 1 1-.1 0'],
];

export default function ProfileMark({ id }: { id: string }) {
    let seed = 0;
    for (let i = 0; i < id.length; i++) seed = (31 * seed + id.charCodeAt(i)) >>> 0;
    const [tone, path] = marks[seed % marks.length];
    return (
        <svg
            aria-hidden="true"
            className="mc-env-mark"
            viewBox="0 0 24 24"
            style={{
                backgroundColor: `var(--tone-${tone}-background)`,
                color: `var(--tone-${tone}-foreground)`,
            }}
        >
            <path d={path} fill="currentColor" fillRule="evenodd" />
        </svg>
    );
}
