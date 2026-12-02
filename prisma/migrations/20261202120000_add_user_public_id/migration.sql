-- Assign a stable numeric ID to existing users and new registrations.
CREATE SEQUENCE "User_publicId_seq" START WITH 100000;
ALTER TABLE "User" ADD COLUMN "publicId" INTEGER NOT NULL DEFAULT nextval('"User_publicId_seq"');
ALTER SEQUENCE "User_publicId_seq" OWNED BY "User"."publicId";
CREATE UNIQUE INDEX "User_publicId_key" ON "User"("publicId");
