export interface AssignmentSection {
  title: string;
  durationLabel: string;
  points: string[];
}

export interface ScreeningAssignment {
  id: "assignment-1" | "assignment-2" | "assignment-3" | "assignment-4" | "assignment-5";
  number: 1 | 2 | 3 | 4 | 5;
  shortTitle: string;
  title: string;
  focus: string;
  prompt: string;
  maxDurationSec: number;
  sections: AssignmentSection[];
}

export const MAX_ASSIGNMENT_DURATION_SEC = 240; // 4 minutes maximum

export const SCREENING_ASSIGNMENTS: ScreeningAssignment[] = [
  {
    id: "assignment-1",
    number: 1,
    shortTitle: "Personal Intro",
    title: "Personal Introduction & Core Strengths",
    focus: "First impression, self-awareness and foundational skills.",
    prompt:
      "Introduce your educational background, key skills, a defining college moment, and how your strengths align with an entry-level role.",
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. Background & Identity",
        durationLabel: "1.5 minutes",
        points: ["Education", "Key skills", "What drives you outside academics"],
      },
      {
        title: "2. Defining Moment",
        durationLabel: "1.5 minutes",
        points: ["One decision or experience in college that shaped your work ethic"],
      },
      {
        title: "3. Why This Role",
        durationLabel: "1 minute",
        points: ["How your strengths align with an entry-level role in the field"],
      },
    ],
  },
  {
    id: "assignment-2",
    number: 2,
    shortTitle: "Problem & Solution",
    title: "Technical / Academic Problem & Solution",
    focus: "Analytical thinking, execution and ownership.",
    prompt:
      "Walk through a difficult academic project, technical bug, or resource crunch, your step-by-step action plan, and the final outcome and takeaway.",
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. The Problem",
        durationLabel: "1 minute",
        points: ["A difficult academic project, technical bug or resource crunch"],
      },
      {
        title: "2. Your Action Plan",
        durationLabel: "1.5 minutes",
        points: ["Exact steps, tools or research used to solve the problem"],
      },
      {
        title: "3. The Result & Takeaway",
        durationLabel: "1.5 minutes",
        points: [
          "How the issue was overcome",
          "Final outcome",
          "What you would do differently next time",
        ],
      },
    ],
  },
  {
    id: "assignment-3",
    number: 3,
    shortTitle: "Adversity & Resilience",
    title: "Personal / Team Adversity & Resilience",
    focus: "Emotional intelligence, adaptability and handling failure.",
    prompt:
      "Share a setback such as a failure, tight deadline, or team conflict, how you managed stress and recovered, and what it taught you.",
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. The Setback",
        durationLabel: "1 minute",
        points: ["A failure, tight deadline or team conflict"],
      },
      {
        title: "2. Overcoming the Hurdle",
        durationLabel: "2 minutes",
        points: [
          "Managing stress",
          "Communicating with peers",
          "Adjusting the approach to recover",
        ],
      },
      {
        title: "3. Growth & Mindset",
        durationLabel: "1 minute",
        points: ["What the experience taught about working under pressure"],
      },
    ],
  },
  {
    id: "assignment-4",
    number: 4,
    shortTitle: "Career Vision",
    title: "Long-Term Career Vision – 5, 10 & 20 Years",
    focus: "Ambition, realism and long-term alignment.",
    prompt:
      "Outline your 5-year mastery goals, 10-year leadership and impact vision, and 20-year legacy and purpose.",
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. 5-Year Vision – Mastery",
        durationLabel: "1.5 minutes",
        points: ["Core skills to master", "Roles to grow into", "Becoming a reliable specialist"],
      },
      {
        title: "2. 10-Year Vision – Leadership & Impact",
        durationLabel: "1.5 minutes",
        points: ["Leading teams", "Owning major projects", "Driving innovation in the industry"],
      },
      {
        title: "3. 20-Year Vision – Legacy & Purpose",
        durationLabel: "1 minute",
        points: [
          "Building a business",
          "Mentoring the next generation",
          "Shaping industry standards",
        ],
      },
    ],
  },
  {
    id: "assignment-5",
    number: 5,
    shortTitle: "Social Impact",
    title: "Social Cause & Tech-Driven Impact",
    focus: "Empathy, innovative thinking and practical application of technology.",
    prompt:
      "Identify a real-world societal issue, propose a practical tech solution (AI, mobile, IoT, or data analytics), and explain how to overcome implementation barriers.",
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. The Social Cause & Why It Matters",
        durationLabel: "1 minute",
        points: [
          "Identify a real-world societal issue (healthcare access, rural education, waste management, or financial inclusion)",
          "Explain why it matters",
        ],
      },
      {
        title: "2. Proposed Tech Solution",
        durationLabel: "2 minutes",
        points: [
          "Explain how AI, mobile apps, IoT or data analytics can practically solve or reduce the problem",
        ],
      },
      {
        title: "3. Challenges & Implementation",
        durationLabel: "1 minute",
        points: [
          "Identify a real-world barrier such as cost, digital literacy or infrastructure",
          "Explain how to overcome it",
        ],
      },
    ],
  },
];

export function getAssignmentById(id: string | undefined): ScreeningAssignment | undefined {
  if (!id) return undefined;
  return SCREENING_ASSIGNMENTS.find((a) => a.id === id);
}
