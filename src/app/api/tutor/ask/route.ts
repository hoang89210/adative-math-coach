import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { askDeepTutor } from "@/lib/deeptutor-client";
import { citationIsInSheet, tutorDocument, type TutorSheet } from "@/lib/tutor";

export const maxDuration = 60;

/**
 * Pythagoras does not answer this itself. It sends the sheet and question to
 * the DeepTutor service, whose agent uses the configured GPT-4o key.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 24 * 1024)) as {
      question?: string;
      sheet?: TutorSheet;
    };
    const question = String(body.question ?? "").trim().slice(0, 500);
    const sheet = body.sheet;
    if (!question) {
      return NextResponse.json({ error: "question is required" }, { status: 400 });
    }
    if (!sheet?.title || !sheet.keyIdea) {
      return NextResponse.json({ error: "A study sheet is required" }, { status: 400 });
    }

    const turned = await askDeepTutor(question, sheet);
    if (!turned.ok) {
      return NextResponse.json(
        { error: turned.error, code: turned.code },
        { status: turned.status },
      );
    }

    const document = tutorDocument(sheet);
    const quoted = turned.answer.match(/"([^"]{12,})"|“([^”]{12,})”/);
    const citation = (quoted?.[1] || quoted?.[2] || "").trim();
    if (!citationIsInSheet(document, citation)) {
      return NextResponse.json({
        answer: "Could not cite the study sheet.",
        citation: null,
        cited: false,
      });
    }
    return NextResponse.json({
      answer: turned.answer.slice(0, 2000),
      citation,
      cited: true,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
