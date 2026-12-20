import { Fragment, useState } from "react";
import { GitHubIcon, LinkedInIcon, MailIcon } from "./Icons";
import profile from "../data/profile.json";
import { supportsFileSystemAccess } from "../lib/fileSystem";
import ProfilePhotoEditor from "./ProfilePhotoEditor";

function CameraIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.5 4h-5L8 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

export default function Hero() {
  const [image, setImage] = useState(profile.heroImage || "");
  const [editing, setEditing] = useState(false);
  // The photo editor writes to your project folder, so it only appears while developing locally.
  const canEdit = import.meta.env.DEV && supportsFileSystemAccess();
  const tagline = "I build scalable backend systems and automation workflows using Django, Python, and React. Currently working full time on client implementation projects, with hands on experience across authentication, real time systems, and API integrations.";

  return (
    <section id="home" className="slide hero">
      <div className="hero-inner">
        <div className="hero-copy">
          <p className="eyebrow">Full Stack Developer</p>
          <h1>Ashad Shaikh</h1>
          <p className="hero-text" aria-label={tagline}>
            {tagline.split(" ").map((word, index) => (
              <Fragment key={`${word}-${index}`}>
                <span>{word}</span>
                {index < tagline.split(" ").length - 1 ? " " : null}
              </Fragment>
            ))}
          </p>
          <div className="hero-actions">
            <a href="#projects" className="btn">View Projects</a>
            <a href="mailto:ashadshaikh.zx@gmail.com" className="btn btn-outline">Get in Touch</a>
          </div>
          <div className="socials">
            <a href="https://github.com/senku0-0" target="_blank" rel="noreferrer" aria-label="GitHub"><GitHubIcon /></a>
            <a href="https://www.linkedin.com/in/ashad--shaikh" target="_blank" rel="noreferrer" aria-label="LinkedIn"><LinkedInIcon /></a>
            <a href="mailto:ashadshaikh.zx@gmail.com" aria-label="Email"><MailIcon /></a>
          </div>
        </div>

        <div className="hero-visual" aria-label="Profile photo">
          <div className="hero-photo-wrap">
            <div className="hero-photo-placeholder">
              {image ? <img src={image} alt="Ashad Shaikh" /> : <span className="hero-photo-initials" aria-hidden="true">AS</span>}
            </div>
            {canEdit && (
              <button
                type="button"
                className="hero-photo-edit"
                onClick={() => setEditing(true)}
                aria-label={image ? "Change profile photo" : "Add profile photo"}
                title={image ? "Change photo" : "Add photo"}
              >
                <CameraIcon />
              </button>
            )}
          </div>
        </div>
      </div>
      {editing && <ProfilePhotoEditor current={image} onClose={() => setEditing(false)} onChanged={setImage} />}
    </section>
  );
}