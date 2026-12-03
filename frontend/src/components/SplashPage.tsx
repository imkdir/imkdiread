import React from "react";
import { AppIcon } from "./AppIcon";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

const SCREENSAVER_UPLOAD_TIMEOUT_MS = 120_000;

interface PageState {
  images: string[];
  index: number;
  isUploading: boolean;
  error?: string;
}

export class SplashPage extends React.Component<
  { mobile?: boolean },
  PageState
> {
  private uploadInputRef = React.createRef<HTMLInputElement>();

  state: PageState = {
    images: [],
    index: 0,
    isUploading: false,
  };

  private setError(message: string) { this.setState({ error: message }); }

  componentDidMount(): void {
    this.loadData();
  }

  render() {
    const { images, index, isUploading, error } = this.state;

    if (this.props.mobile) {
      const image = images[index];
      return (
        <main className="mobile-home">
          <button
            type="button"
            style={{
              ...styles.mobilePhoto,
              backgroundImage: image ? "url(" + JSON.stringify(resolveApiUrl(image)) + ")" : undefined,
            }}
            aria-label="Refresh photo background"
            onClick={() => {
              if (images.length > 1) this.nextScreenshot();
              else void this.loadData();
            }}
          />
          {error && <p role="alert">{error}</p>}
        </main>
      );
    }

    const isAdmin = this.getIsAdmin();

    return (
      <div style={styles.root}>
        <div style={styles.container}>
          <button
            type="button"
            style={styles.button}
            aria-label="Browse library"
            onClick={() => window.dispatchEvent(new Event("open-search-drawer"))}
          >
            {images.length ? (
              <span
                className="splash-title"
                style={{
                  backgroundImage: `url(${images[index]})`,
                  ...styles.clipText,
                }}
              >
                {"P D F"}
              </span>
            ) : "Browse library"}
          </button>
          {error && <p role="alert">{error}</p>}
          <div style={styles.actions}>
            {isAdmin && (
              <>
                <button
                  onClick={() => this.uploadInputRef.current?.click()}
                  style={styles.button}
                  type="button"
                  disabled={isUploading}
                  aria-label="Upload screensaver"
                  title="Upload screensaver"
                >
                  <AppIcon name="upload" size={24} style={styles.buttonIcon} />
                </button>
                <input
                  ref={this.uploadInputRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(event) => {
                    void this.handleUpload(event);
                  }}
                />
              </>
            )}
            <button
              onClick={() => this.nextScreenshot()}
              style={styles.button}
              type="button"
              aria-label="Next screensaver"
              title="Next screensaver"
            >
              <AppIcon name="instagram" size={24} style={styles.buttonIcon} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  loadData() {
    this.setState({ error: undefined });
    request("/api/screensavers")
      .then(async (res) => {
        const data = await readJsonSafe<{
          images?: string[];
          index?: number;
          error?: string;
        }>(res);
        if (!res.ok || !data?.images) {
          throw new Error(
            getApiErrorMessage(data, "Failed to load screensavers."),
          );
        }
        return data;
      })
      .then((data) => {
        this.setState({
          images: data.images || [],
          index: data.index || 0,
        });
      })
      .catch((err) => {
        console.error("Failed to load data:", err);
        this.setError("Failed to load screensavers.");
      });
  }

  getIsAdmin() {
    try {
      const rawUser = localStorage.getItem("user");
      if (!rawUser) return false;
      const user = JSON.parse(rawUser) as { role?: string };
      return user?.role === "admin";
    } catch {
      return false;
    }
  }

  async handleUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    const formData = new FormData();
    formData.append("file", file);

    this.setState({ isUploading: true, error: undefined });

    try {
      const res = await request("/api/screensavers", {
        method: "POST",
        body: formData,
        timeoutMs: SCREENSAVER_UPLOAD_TIMEOUT_MS,
      });
      const data = await readJsonSafe<{
        success?: boolean;
        error?: string;
      }>(res);

      if (!res.ok || !data?.success) {
        throw new Error(
          getApiErrorMessage(data, "Failed to upload screensaver."),
        );
      }

      await this.loadData();
    } catch (error) {
      console.error("Failed to upload screensaver:", error);
      this.setError(error instanceof Error ? error.message : "Failed to upload screensaver.");
    } finally {
      this.setState({ isUploading: false });
    }
  }

  nextScreenshot() {
    this.setState(({ index, images }) =>
      images.length ? { index: (index + 1) % images.length } : null,
    );
  }
}

const styles: { [key: string]: React.CSSProperties } = {
  mobilePhoto: {
    display: "block",
    width: "100%",
    height: "100dvh",
    padding: 0,
    border: 0,
    backgroundColor: "var(--page-background)",
    backgroundPosition: "center",
    backgroundSize: "cover",
    backgroundRepeat: "no-repeat",
    cursor: "pointer",
  },
  root: {
    display: "flex",
    flexDirection: "column",
    minHeight: "100vh",
    fontFamily: "arial, sans-serif",
    backgroundColor: "var(--page-background)",
    color: "var(--text-main)",
  },
  container: {
    display: "flex",
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  clipText: {
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    WebkitTextFillColor: "transparent",
    color: "transparent",
    backgroundPosition: "center",
    backgroundSize: "cover",
  },
  button: {
    border: "none",
    color: "var(--text-main)",
    backgroundColor: "transparent",
    padding: "8px 8px",
    cursor: "pointer",
  },
  actions: {
    position: "absolute",
    right: "20px",
    bottom: "20px",
    display: "flex",
    alignItems: "center",
    gap: "8px",
  },
  buttonIcon: {
    width: "24px",
    height: "24px",
  },
};
