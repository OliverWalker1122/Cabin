import { memo } from 'react';

// Let the orbits stretch with the pane while the astronaut keeps its proportions.
export default memo(function AstronautScene() {
    return (
        <div className="mc-env-orbit" aria-hidden="true">
            <svg viewBox="0 0 360 112" preserveAspectRatio="none" fill="none">
                <g stroke="var(--orbit)" strokeWidth=".9">
                    <path opacity=".28" d="M-12 84Q111 110 379-15M78 132Q133 76 367 53" />
                    <path opacity=".32" strokeDasharray="3 6" d="M6 10Q87 71 374 98" />
                    <path opacity=".17" d="M218 126Q310 76 391 84L390 126" fill="var(--orbit)" />
                    <path opacity=".42" d="M260 122Q320 93 376 92" />
                </g>
                <path d="m26 57 56-26m-17 2 8-4m242 3 29-15" stroke="var(--orbit)" opacity=".55" />
            </svg>
            <svg viewBox="0 0 230 112" preserveAspectRatio="xMaxYMid meet">
                <g fill="var(--starlight)">
                    <path d="m91 15 1.5 5.5L98 22l-5.5 1.5L91 29l-1.5-5.5L84 22l5.5-1.5zM201 70l1.4 4.6L207 76l-4.6 1.4L201 82l-1.4-4.6L195 76l4.6-1.4z" />
                    <path d="M21 17h2v2h-2zM68 85h2v2h-2zM185 17h2v2h-2zM104 38h1.5v1.5H104zM213 42h2v2h-2zM164 96h2v2h-2z" />
                    <circle cx="115" cy="10" r="1.4" />
                </g>
                <g transform="translate(46 49) rotate(-23)">
                    <circle r="19" fill="var(--planet)" />
                    <path
                        d="M-14-13Q1-8 17-8M-17-6Q-5-2 19-3"
                        fill="none"
                        stroke="var(--starlight)"
                        strokeWidth="2"
                        opacity=".45"
                    />
                    <path
                        d="M13-14A19 19 0 0 1-18 6Q13 12 13-14"
                        fill="var(--planet-shadow, #116658)"
                        opacity=".42"
                    />
                    <path
                        d="M-19-4C-47-2-36 6 0 6S47-2 19-4"
                        fill="none"
                        stroke="var(--ring)"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                    />
                </g>
                <g strokeLinecap="round" strokeLinejoin="round">
                    <path
                        d="M-4 96C52 67 94 126 103 92Q105 82 93 81C73 79 93 110 132 64"
                        stroke="var(--orbit)"
                        strokeWidth="1.8"
                        fill="none"
                    />
                    <g
                        transform="translate(147 56) rotate(18)"
                        fill="var(--suit, #f8fff4)"
                        stroke="var(--suit-outline, #0c4141)"
                        strokeWidth="1.8"
                    >
                        {/* Life support pack and tether connector */}
                        <rect
                            x="-22"
                            y="-10"
                            width="40"
                            height="30"
                            rx="6"
                            fill="var(--suit-shadow, #7cb9ae)"
                        />
                        <path d="M-22 3h-4v8h4" fill="#f7be69" />
                        {/* Boots, knee seams and soles */}
                        <path d="M-15 12l-8 17-7-1q-5 1-5 8l16 5q4 1 6-3l10-14L6 39l-3 4q-2 5 1 7l18-4-1-9L13 9" />
                        <path
                            d="M-16 16h30l2 8-13-2-6 2-7-1-7 11-6-2zM-34 34l19 5-3 3-17-5zM3 47l19-4v4L4 51z"
                            fill="var(--suit-shadow, #86c7b6)"
                            stroke="none"
                        />
                        <path d="M-35 36l16 5q3 1 5-2M4 50l18-4M-19 22l11 6M4 30l13-4" />
                        <path d="M-19 25l9 4M5 33l12-4" stroke="#f8b260" strokeWidth="3" />
                        {/* Sleeves and a raised glove */}
                        <path d="M-10-8q-9-6-16 4l-10-3q-1-8-5-5l-1 3q-9-4-8 4 1 6 10 7l15 7q6 2 15-6M11-8q7-4 12 0l3 3 6-11-3-4q-2-6 3-4l1 1q-2-9 2-9l3 5q1-9 5-4l-1 6q5-4 5 0l-2 7-4 5Q36 8 27 9q-5 0-14-5" />
                        <path d="M-36-6l-4 8 5 2 4-9zM31-15l10 3-2 5-10-3z" fill="#ffbb64" />
                        <path
                            d="M-32 4l7 3 9-3M22 4q7 6 12-4"
                            stroke="var(--suit-shadow, #81c6b7)"
                            strokeWidth="3"
                            fill="none"
                        />
                        {/* Suit, belt and chest controls */}
                        <path d="M-14-10h27l3 25q-14 6-32 0z" />
                        <path
                            d="M-15 9q15 6 30 0v6q-15 5-30 0z"
                            fill="var(--suit-shadow, #89c6b8)"
                        />
                        <rect
                            x="-9"
                            y="-3"
                            width="18"
                            height="12"
                            rx="2.6"
                            fill="var(--suit-panel, #b8e1d1)"
                        />
                        <path d="M-5 1H5M-5 5h2" />
                        <circle cx="4" cy="5" r="1.6" fill="#f99242" stroke="none" />
                        {/* Helmet and reflected light */}
                        <rect x="-24" y="-28" width="48" height="14" rx="4" fill="#f7bd68" />
                        <path d="M-21-24q0-20 21-21 21 0 21 21 0 19-21 19t-21-19Z" />
                        <path
                            d="M-18-19q3 9 18 9 14 0 18-10-1 13-18 13-16 0-18-12"
                            fill="var(--suit-shadow, #9cd3c4)"
                            stroke="none"
                        />
                        <rect
                            x="-17"
                            y="-36"
                            width="34"
                            height="24"
                            rx="11"
                            fill="var(--visor, #103745)"
                        />
                        <path
                            d="M-14-21q7-12 26-11-23-7-26 11"
                            fill="var(--visor-light, #83e7cf)"
                            stroke="none"
                        />
                        <path
                            d="M-11-17q19 1 25-11 4 17-25 11"
                            fill="var(--visor-reflection, #2a817e)"
                            stroke="none"
                        />
                        <path d="M-12-26q1-5 8-6" stroke="#fff" strokeWidth="2.4" fill="none" />
                        <circle cx="9" cy="-23" r="1.6" fill="#ffd58a" stroke="none" />
                    </g>
                </g>
            </svg>
        </div>
    );
});
