import resumeDocumentV2 from "./resumeDocument.v2.json" with { type: "json" };

const resumeDocumentFixture = () =>
  JSON.parse(JSON.stringify(resumeDocumentV2));

const setFullPageHtml = () => {
  document.body.innerHTML = `
    <div id="jsonErrorBanner" class="hidden print:hidden"></div>
    <div id="profilePlaceholderOverlay" class="overlay-placeholder opacity-100"></div>
    <h1 id="profileName"></h1>
    <img id="profileImage" />
    <span id="profileLocationPart1"></span>
    <span id="profileLocationPart2"></span>
    <a id="profileEmailLink"><span id="profileEmailText1"></span><span id="profileEmailText2"></span></a>
    <a id="profileGithubLink"><span id="profileGithubText"></span></a>
    <span id="profileMobile"></span>
    <ul id="skillsList" class="relative">
      <div id="skillsPlaceholderOverlay" class="overlay-placeholder opacity-100"></div>
    </ul>
    <div id="languagesContainer" class="relative">
      <div id="languagesPlaceholderOverlay" class="overlay-placeholder opacity-100"></div>
    </div>
    <h1 id="professionalSummaryHeading" class="text-2xl">Professional Summary</h1>
    <div id="professionalSummaryContainer" class="relative">
      <div id="professionalSummaryPlaceholderOverlay" class="overlay-placeholder opacity-100"></div>
    </div>
    <h1 id="educationHeading">Education</h1>
    <div id="educationContainer" class="relative">
      <div id="educationPlaceholderOverlay" class="overlay-placeholder opacity-100"></div>
    </div>
    <div id="experienceContainer" class="relative">
      <div id="experiencePlaceholderOverlay" class="overlay-placeholder opacity-100"></div>
    </div>
    <button id="projectsViewToggle" type="button">Show Static List</button>
    <button id="projectsCarouselPrev" type="button">Prev</button>
    <button id="projectsCarouselNext" type="button">Next</button>
    <div id="projectsContainer" class="relative">
      <div id="projectsPlaceholderOverlay" class="overlay-placeholder opacity-100"></div>
      <div id="projectsCarousel" class="projects-carousel">
        <div class="projects-carousel-viewport">
          <div class="projects-carousel-track"></div>
        </div>
      </div>
    </div>
  `;
};

export { resumeDocumentFixture, setFullPageHtml };
