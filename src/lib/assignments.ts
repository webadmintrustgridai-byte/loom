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
  minDurationSec: number;
  maxDurationSec: number;
  sections: AssignmentSection[];
}

export const MIN_ASSIGNMENT_DURATION_SEC = 120;
export const MAX_ASSIGNMENT_DURATION_SEC = 180;
// Recorders stop up to a second late and containers round, so allow a small margin.
const DURATION_TOLERANCE_SEC = 2;

export const SCREENING_ASSIGNMENTS: ScreeningAssignment[] = [
  {
    id: "assignment-1",
    number: 1,
    shortTitle: "Personal Intro",
    title: "Personal Introduction & Core Strengths",
    focus: "First impression, self-awareness and foundational skills.",
    prompt:
      "Introduce your educational background, key skills, a defining college moment, and how your strengths align with an entry-level role.",
    minDurationSec: MIN_ASSIGNMENT_DURATION_SEC,
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. Background & Identity",
        durationLabel: "60 seconds",
        points: ["Explain your education and key skills.", "What drives you outside academics?"],
      },
      {
        title: "2. Defining Moment",
        durationLabel: "60 seconds",
        points: ["Describe one decision or experience during college that shaped your work ethic."],
      },
      {
        title: "3. Why This Role",
        durationLabel: "60 seconds",
        points: ["How do your strengths align with an entry-level role in your chosen field?"],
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
    minDurationSec: MIN_ASSIGNMENT_DURATION_SEC,
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. The Problem",
        durationLabel: "45 seconds",
        points: [
          "Describe a difficult academic project, technical bug, or resource challenge you faced.",
        ],
      },
      {
        title: "2. Your Action Plan",
        durationLabel: "75 seconds",
        points: ["Explain the steps, tools, and research you used to solve the problem."],
      },
      {
        title: "3. The Result & Takeaway",
        durationLabel: "60 seconds",
        points: [
          "Explain the outcome and lessons learned.",
          "What would you do differently next time?",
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
    minDurationSec: MIN_ASSIGNMENT_DURATION_SEC,
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. The Setback",
        durationLabel: "45 seconds",
        points: ["Describe a failure, tight deadline, or team conflict."],
      },
      {
        title: "2. Overcoming the Hurdle",
        durationLabel: "90 seconds",
        points: [
          "Explain how you managed stress, communicated with peers, and adjusted your approach.",
        ],
      },
      {
        title: "3. Growth & Mindset",
        durationLabel: "45 seconds",
        points: ["What did the experience teach you about working under pressure?"],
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
    minDurationSec: MIN_ASSIGNMENT_DURATION_SEC,
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. 5-Year Vision – Mastery",
        durationLabel: "60 seconds",
        points: [
          "Which skills do you want to master and roles do you want to achieve?",
          "How will you become a reliable specialist?",
        ],
      },
      {
        title: "2. 10-Year Vision – Leadership & Impact",
        durationLabel: "60 seconds",
        points: [
          "Describe how you see yourself leading teams, managing major projects, or driving innovation.",
        ],
      },
      {
        title: "3. 20-Year Vision – Legacy & Purpose",
        durationLabel: "60 seconds",
        points: [
          "Explain your broader aspirations, such as entrepreneurship, mentoring, or contributing to industry development.",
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
    minDurationSec: MIN_ASSIGNMENT_DURATION_SEC,
    maxDurationSec: MAX_ASSIGNMENT_DURATION_SEC,
    sections: [
      {
        title: "1. The Social Cause & Why It Matters",
        durationLabel: "45 seconds",
        points: ["Identify a real-world societal issue and explain why it matters to you."],
      },
      {
        title: "2. Proposed Tech Solution",
        durationLabel: "90 seconds",
        points: [
          "Explain how AI, mobile applications, IoT, or data analytics could address the problem.",
        ],
      },
      {
        title: "3. Challenges & Implementation",
        durationLabel: "45 seconds",
        points: [
          "Identify a practical implementation challenge and explain how you would overcome it.",
        ],
      },
    ],
  },
];

export function isWithinAssignmentDuration(
  durationSec: number,
  assignment: Pick<ScreeningAssignment, "minDurationSec" | "maxDurationSec">,
): boolean {
  return (
    durationSec >= assignment.minDurationSec - DURATION_TOLERANCE_SEC &&
    durationSec <= assignment.maxDurationSec + DURATION_TOLERANCE_SEC
  );
}

export function getAssignmentById(id: string | undefined): ScreeningAssignment | undefined {
  if (!id) return undefined;
  return SCREENING_ASSIGNMENTS.find((a) => a.id === id);
}
