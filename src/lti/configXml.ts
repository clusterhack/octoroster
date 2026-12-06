// GET /lti/config.xml: the Canvas LTI 1.1 XML config for a "By URL"
// install. Everything Canvas needs comes from PUBLIC_BASE_URL, never from
// request headers.

import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.js";
// XML 1.0 needs the same five escapes as HTML (&#39; is valid XML), so the
// auto-escaping html`` template doubles as an XML template here.
import { html } from "../lib/html.js";

export const TOOL_TITLE = "Octoroster";
/** Label of the link in the course navigation menu. */
export const NAV_TEXT = "GitHub Link";
export const TOOL_DESCRIPTION =
  "Links each course member's GitHub account to their Canvas login, for course rosters.";

/** The XML config for a tool served at `publicBaseUrl`. */
export function buildConfigXml(publicBaseUrl: string): string {
  const launchUrl = `${publicBaseUrl}/lti/launch`;
  return String(html`<?xml version="1.0" encoding="UTF-8"?>
<cartridge_basiclti_link xmlns="http://www.imsglobal.org/xsd/imslticc_v1p0"
    xmlns:blti="http://www.imsglobal.org/xsd/imsbasiclti_v1p0"
    xmlns:lticm="http://www.imsglobal.org/xsd/imslticm_v1p0"
    xmlns:lticp="http://www.imsglobal.org/xsd/imslticp_v1p0"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://www.imsglobal.org/xsd/imslticc_v1p0 http://www.imsglobal.org/xsd/lti/ltiv1p0/imslticc_v1p0.xsd http://www.imsglobal.org/xsd/imsbasiclti_v1p0 http://www.imsglobal.org/xsd/lti/ltiv1p0/imsbasiclti_v1p0.xsd http://www.imsglobal.org/xsd/imslticm_v1p0 http://www.imsglobal.org/xsd/lti/ltiv1p0/imslticm_v1p0.xsd http://www.imsglobal.org/xsd/imslticp_v1p0 http://www.imsglobal.org/xsd/lti/ltiv1p0/imslticp_v1p0.xsd">
  <blti:title>${TOOL_TITLE}</blti:title>
  <blti:description>${TOOL_DESCRIPTION}</blti:description>
  <blti:launch_url>${launchUrl}</blti:launch_url>
  <blti:custom>
    <lticm:property name="canvas_user_login_id">$Canvas.user.loginId</lticm:property>
    <lticm:property name="canvas_user_id">$Canvas.user.id</lticm:property>
    <lticm:property name="canvas_course_id">$Canvas.course.id</lticm:property>
    <lticm:property name="canvas_course_sections">$Canvas.course.sections</lticm:property>
  </blti:custom>
  <blti:extensions platform="canvas.instructure.com">
    <lticm:property name="tool_id">octoroster</lticm:property>
    <lticm:property name="privacy_level">public</lticm:property>
    <lticm:options name="course_navigation">
      <lticm:property name="url">${launchUrl}</lticm:property>
      <lticm:property name="text">${NAV_TEXT}</lticm:property>
      <lticm:property name="visibility">members</lticm:property>
      <lticm:property name="default">enabled</lticm:property>
      <lticm:property name="enabled">true</lticm:property>
    </lticm:options>
  </blti:extensions>
  <cartridge_bundle identifierref="BLTI001_Bundle"/>
  <cartridge_icon identifierref="BLTI001_Icon"/>
</cartridge_basiclti_link>
`);
}

export function registerConfigXmlRoute(
  app: FastifyInstance,
  deps: AppDeps,
): void {
  // The config only changes with PUBLIC_BASE_URL, so build it once.
  const xml = buildConfigXml(deps.config.publicBaseUrl);
  app.get("/lti/config.xml", (_request, reply) =>
    reply.header("content-type", "application/xml; charset=utf-8").send(xml),
  );
}
