import React, { useState, useRef } from "react";
import { Upload, X, FileVideo } from "lucide-react";

interface FileUploadProps {
  onUpload: (file: File) => void;
  status: string;
}

export default function FileUpload05({ onUpload, status }: FileUploadProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = (file: File) => {
    if (file && file.type.startsWith("video/")) {
      setSelectedFile(file);
    } else {
      alert("Please upload a valid video file.");
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  };

  const handleRemove = () => {
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFile) {
      onUpload(selectedFile);
    }
  };

  const formatSize = (bytes: number) => {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const dm = 2;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i];
  };

  return (
    <div className="file-upload-wrapper">
      <form onSubmit={handleSubmit} className="file-upload-form">
        <h3 className="file-upload-title">File Upload</h3>
        <div 
          className={`file-upload-dropzone ${isDragging ? "dragging" : ""}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
        >
          <div className="file-upload-dropzone-content">
            <Upload className="file-upload-icon" aria-hidden={true} />
            <div className="file-upload-label-text">
              Drag and drop or choose file to upload
            </div>
            <input
              id="file-upload-4"
              name="file-upload-4"
              type="file"
              accept="video/*"
              ref={fileInputRef}
              onChange={handleFileChange}
              style={{ display: "none" }}
              disabled={status === 'uploading' || status === 'processing'}
            />
          </div>
        </div>
        <p className="file-upload-description">
          Recommended max. size: 10 MB, Accepted file types: MP4, AVI, MOV, WEBM.
        </p>

        {selectedFile && (
          <div className="file-upload-card">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleRemove();
              }}
              className="file-upload-card-remove"
              aria-label="Remove"
              disabled={status === 'uploading' || status === 'processing'}
            >
              <X style={{ width: "16px", height: "16px" }} aria-hidden={true} />
            </button>
            <div className="file-upload-card-icon-container">
              <FileVideo
                style={{ width: "20px", height: "20px", color: "var(--text-primary)" }}
                aria-hidden={true}
              />
            </div>
            <div className="file-upload-card-details">
              <p className="file-upload-card-name">
                {selectedFile.name}
              </p>
              <p className="file-upload-card-meta">
                <span>{formatSize(selectedFile.size)}</span>
                <span>{status === 'uploading' ? 'Uploading...' : status === 'processing' ? 'Processing...' : 'Completed'}</span>
              </p>
            </div>
          </div>
        )}

        <div className="file-upload-actions">
          <button
            type="button"
            onClick={handleRemove}
            disabled={!selectedFile || status === 'uploading' || status === 'processing'}
            className="file-upload-btn-cancel"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!selectedFile || status === 'uploading' || status === 'processing'}
            className="file-upload-btn-submit"
          >
            Upload
          </button>
        </div>
      </form>
    </div>
  );
}
