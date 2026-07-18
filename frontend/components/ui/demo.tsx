import FileUpload05 from "@/components/ui/file-upload-1";

export default function DemoOne() {
  return <FileUpload05 onUpload={(file) => console.log("Uploading file:", file.name)} status="idle" />;
}
