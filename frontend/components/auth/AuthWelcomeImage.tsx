import Image from "next/image";

export function AuthWelcomeImage() {
  return (
    <div className="relative -mx-5 -mt-5 mb-6 aspect-[3/2] overflow-hidden rounded-t-xl sm:-mx-8 sm:-mt-8">
      <Image
        src="/auth-welcome.webp"
        alt=""
        fill
        priority
        sizes="(max-width: 448px) 100vw, 448px"
        className="object-cover object-[center_25%]"
      />
    </div>
  );
}
